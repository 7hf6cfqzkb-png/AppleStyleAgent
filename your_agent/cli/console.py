from __future__ import annotations

import asyncio
import logging
import os
import sys
from pathlib import Path

from your_agent.cli.config import ConsoleConfig, parse_cli_args
from your_agent.cli.output import OutputFormatter
from your_agent.cli.processor import MessageProcessor
from your_agent.core.agent import Agent
from your_agent.core.config import AgentConfig

logger = logging.getLogger(__name__)

WELCOME = """
╔══════════════════════════════════════════════════════════╗
║  🤖 Your Agent — Interactive Console                    ║
║                                                        ║
║  Type your prompt and press Enter.                     ║
║  Use /help for commands, /exit to quit.                ║
║  Agent Skills are available — just ask naturally.      ║
╚══════════════════════════════════════════════════════════╝
""".strip()

HELP_TEXT = """
\033[1mCommands:\033[0m
  /help          Show this help
  /exit, /quit   Exit the console
  /usage         Show current context usage
  /clear         Clear the screen
  /sessions      List recent sessions
  /resume <id>   Resume a specific session

\033[1mTips:\033[0m
  - Type anything else to send it as a prompt to the agent
  - Skills are available through the Skill tool — just ask
  - Ctrl+C interrupts the current generation
  - Use --show-think to see Claude's thinking process
  - Use --model to pick a specific Claude model
""".strip()


class ConsoleQuitError(Exception):
    """Raised to signal clean exit from the console."""


class Console:
    """Interactive REPL console for the Python Agent.

    Usage::

        cfg = ConsoleConfig(permission_mode="dontAsk")
        agent_cfg = AgentConfig(memory_dir="./memory")
        console = Console(cfg, agent_cfg)
        await console.run()
    """

    PROMPT = "\n\033[1;36mYou>\033[0m "

    def __init__(
        self,
        console_config: ConsoleConfig,
        agent_config: AgentConfig,
    ):
        self.console_config = console_config
        self.agent_config = agent_config
        self._agent: Agent | None = None
        self._running = False
        self._output = OutputFormatter(show_think=console_config.show_think)
        self._processor = MessageProcessor()

    @property
    def prompt_text(self) -> str:
        return self.PROMPT

    async def run(self) -> None:
        """Start the interactive REPL loop."""
        print(WELCOME)

        # Build agent config from console flags
        if self.console_config.max_turns is not None:
            self.agent_config.max_turns = self.console_config.max_turns
        self.agent_config.permission_mode = self.console_config.permission_mode

        # Handle --dry-run
        if self.console_config.dry_run:
            self._print_config()
            return

        try:
            async with Agent(self.agent_config) as agent:
                self._agent = agent
                self._running = True

                model_label = (
                    self.console_config.model
                    or self.agent_config.anthropic_model
                    or "default"
                )
                print(f"\n\033[90mModel: {model_label}\033[0m")
                print(
                    f"\033[90mPermission mode: {self.agent_config.permission_mode}\033[0m"
                )
                print("\033[90mType /help for commands, /exit to quit.\033[0m")

                await self._input_loop()

        except KeyboardInterrupt:
            print("\n\033[90mInterrupted. Goodbye.\033[0m")
        except ConsoleQuitError:
            print("\n\033[90mGoodbye.\033[0m")
        except Exception as e:
            self._output.on_error(str(e))
            raise

    async def _input_loop(self) -> None:
        """Main input loop — read prompts, send to agent, display responses."""
        while self._running:
            try:
                user_input = await self._read_input()
            except KeyboardInterrupt:
                print("\n\033[90mUse /exit to quit.\033[0m")
                continue
            except EOFError:
                print("\n\033[90mGoodbye.\033[0m")
                self._running = False
                break

            user_input = user_input.strip()
            if not user_input:
                continue

            # Handle slash commands
            if self._is_slash_command(user_input):
                should_exit = self._handle_slash_command(user_input)
                if should_exit:
                    self._running = False
                    break
                continue

            # Send to agent and display response
            try:
                await self._send_and_display(user_input)
            except KeyboardInterrupt:
                print("\n\033[33mInterrupted. Type a new prompt or /exit.\033[0m")
            except Exception as e:
                self._output.on_error(f"{type(e).__name__}: {e}")

    # ------------------------------------------------------------------
    # Input
    # ------------------------------------------------------------------

    async def _read_input(self) -> str:
        """Read a line of user input. Uses prompt_toolkit if available."""
        try:
            from prompt_toolkit import PromptSession
            from prompt_toolkit.history import FileHistory
            from prompt_toolkit.styles import Style

            # Lazy init the prompt session
            if not hasattr(self, "_prompt_session"):
                history_file = Path.home() / ".your_agent_history"
                self._prompt_session = PromptSession(
                    history=FileHistory(str(history_file)),
                    style=Style.from_dict({
                        "prompt": "bold cyan",
                    }),
                )

            # Use asyncio to run the prompt in executor (prompt_toolkit is sync)
            loop = asyncio.get_event_loop()
            return await loop.run_in_executor(
                None,
                self._prompt_session.prompt,
                [("class:prompt", "You> ")],
            )
        except ImportError:
            return input(self.prompt_text)

    # ------------------------------------------------------------------
    # Agent communication
    # ------------------------------------------------------------------

    async def _send_and_display(self, prompt: str) -> None:
        """Send a prompt to the agent and display the streaming response."""
        if self._agent is None:
            self._output.on_error("Agent not connected.")
            return

        # Enable partial messages for streaming
        if self._agent._client:
            self._agent._client._options.include_partial_messages = True

        print()  # blank line before response
        await self._agent._client.query(prompt)

        async for msg in self._agent._client.receive_response():
            self._processor.process(msg, self._output)

    # ------------------------------------------------------------------
    # Slash commands
    # ------------------------------------------------------------------

    @staticmethod
    def _is_slash_command(text: str) -> bool:
        return text.strip().startswith("/")

    def _handle_slash_command(self, text: str) -> bool:
        """Handle a slash command. Returns True if console should exit."""
        stripped = text.strip()
        if not stripped:
            return False
        cmd = stripped.lower().split()[0]

        if cmd in ("/exit", "/quit", "/q"):
            print("\033[90mExiting...\033[0m")
            self._running = False
            return True

        elif cmd == "/help":
            print(HELP_TEXT)
            return False

        elif cmd == "/clear":
            os.system("clear" if os.name == "posix" else "cls")
            print(WELCOME)
            return False

        elif cmd == "/usage":
            if self._agent and self._agent._client:
                try:
                    loop = asyncio.get_event_loop()
                    usage = loop.run_until_complete(
                        self._agent.context_usage()
                    )
                    pct = usage.get("percentage", 0)
                    total = usage.get("totalTokens", 0)
                    max_t = usage.get("maxTokens", "?")
                    print(
                        f"\033[90mContext: {total} / {max_t} tokens "
                        f"({pct:.1f}%)\033[0m"
                    )
                except Exception as e:
                    print(f"\033[90mCould not get usage: {e}\033[0m")
            else:
                print("\033[90mNo active session.\033[0m")
            return False

        elif cmd == "/sessions":
            print("\033[90mSession listing not yet implemented.\033[0m")
            return False

        elif cmd == "/resume":
            parts = text.strip().split()
            if len(parts) > 1:
                print(
                    f"\033[90mSession resume not yet implemented. "
                    f"ID: {parts[1]}\033[0m"
                )
            else:
                print("\033[90mUsage: /resume <session-id>\033[0m")
            return False

        else:
            print(
                f"\033[90mUnknown command: {cmd}. "
                f"Type /help for available commands.\033[0m"
            )
            return False

    # ------------------------------------------------------------------
    # Config display
    # ------------------------------------------------------------------

    def _print_config(self) -> None:
        """Print the current configuration (--dry-run)."""
        model_display = (
            self.console_config.model
            or self.agent_config.anthropic_model
            or "default"
        )
        base_url_display = self.agent_config.anthropic_base_url or "default"
        key_display = "***" if self.agent_config.anthropic_api_key else "not set"

        print("Configuration:")
        print(f"  model:            {model_display}")
        print(f"  base_url:         {base_url_display}")
        print(f"  api_key:          {key_display}")
        print(f"  permission_mode:  {self.console_config.permission_mode}")
        print(f"  show_think:       {self.console_config.show_think}")
        print(f"  max_turns:        {self.console_config.max_turns or 'unlimited'}")
        print(f"  resume_session:   {self.console_config.resume_session or 'none'}")
        print(f"  continue:         {self.console_config.continue_conversation}")
        print(f"  memory_dir:       {self.agent_config.memory_dir}")
        print(f"  gitlab_enabled:   {self.agent_config.gitlab_enabled}")
        print(f"  browser_enabled:  {self.agent_config.browser_enabled}")


# ------------------------------------------------------------------
# Entry point
# ------------------------------------------------------------------


def main() -> None:
    """CLI entry point: your-agent console."""
    console_cfg = parse_cli_args(sys.argv)

    agent_cfg = AgentConfig(
        permission_mode=console_cfg.permission_mode,
    )
    if console_cfg.max_turns is not None:
        agent_cfg.max_turns = console_cfg.max_turns

    console = Console(
        console_config=console_cfg,
        agent_config=agent_cfg,
    )

    # Enable debug logging if AGENT_LOG_LEVEL is set
    log_level = os.environ.get("AGENT_LOG_LEVEL", "WARNING")
    logging.basicConfig(
        level=getattr(logging, log_level.upper(), logging.WARNING),
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    try:
        asyncio.run(console.run())
    except Exception:
        logger.exception("Console crashed")
        sys.exit(1)


if __name__ == "__main__":
    main()
