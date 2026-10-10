async def _drain_stream(agent: Agent, prompt: str, session_id: str) -> tuple[str, bool]:
            """Stream *prompt* through *agent* to completion.

            Forwards every message to the WebSocket client and persists to the
            session store.  [QUESTIONS] blocks are stripped from what the user
            sees but the raw text is accumulated in the return value.

            Returns ``(accumulated_text, was_stopped)``.
            """
            full_text = ""
            async for sdk_msg in agent.stream(prompt):
                if is_stop_requested(session_id):
                    return full_text, True
                # Capture token usage from ResultMessage for stats
                if isinstance(sdk_msg, ResultMessage) and sdk_msg.usage:
                    try:
                        u = sdk_msg.usage
                        await session_manager.save_token_usage(
                            session_id,
                            input_tokens=u.get("input_tokens", 0),
                            output_tokens=u.get("output_tokens", 0),
                            cache_read_tokens=u.get("cache_read_input_tokens", 0),
                            cache_write_tokens=u.get("cache_creation_input_tokens", 0),
                            model=getattr(sdk_msg, "model", "") or "",
                        )
                        # Send live token usage to frontend
                        stats = await session_manager.get_token_stats(session_id)
                        await websocket.send_json(
                            StreamMessage(
                                type="token_usage",
                                session_id=session_id,
                                text=json.dumps(stats),
                            ).model_dump(exclude_none=True)
                        )
                    except Exception:
                        logger.exception("Failed to save token usage")
                    # Capture Claude Code session ID for session resume.
                    # ResultMessage.uuid is the API response UUID — NOT the
                    # conversation UUID.  ResultMessage.session_id is the
                    # Claude Code session UUID, which is what --resume needs.
                    if sdk_msg.session_id:
                        try:
                            await session_manager.set_resume_uuid(session_id, sdk_msg.session_id)
                        except Exception:
                            logger.exception("Failed to save resume uuid")
                while True:
                    ui_msg = format_sdk_message(sdk_msg)
                    if ui_msg is None:
                        break
                    # Stamp every outgoing frame with session_id so the
                    # frontend can route it to the correct session in
                    # parallel mode.
                    ui_msg.session_id = session_id
                    if ui_msg.type in ("assistant", "thinking") and ui_msg.text:
                        if ui_msg.type == "assistant":
                            full_text += ui_msg.text
                        clean = _strip_questions_markers(ui_msg.text)
                        if clean:
                            clean_msg = StreamMessage(type=ui_msg.type, text=clean, session_id=session_id)
                            await websocket.send_json(
                                clean_msg.model_dump(exclude_none=True)
                            )
                    else:
                        await websocket.send_json(
                            ui_msg.model_dump(exclude_none=True)
                        )
                    if ui_msg.type not in ("done",):
                        db_type = "text" if ui_msg.type == "assistant" else ui_msg.type
                        await session_manager.save_message(
                            session_id,
                            "assistant",
                            db_type,
                            json.dumps(ui_msg.model_dump(exclude_none=True)),
                        )
            # A stop may have arrived after the SDK stream exhausted normally
            # but before the next prompt. The disconnect task scheduled by
            # request_stop fires asynchronously and leaves the agent in a
            # half-dead state — the next prompt would hit "ProcessTransport
            # is not ready for writing" or silently hang. Treat any stop
            # flag set during this turn as invalidating.
            if is_stop_requested(session_id):
                return full_text, True
            return full_text, False