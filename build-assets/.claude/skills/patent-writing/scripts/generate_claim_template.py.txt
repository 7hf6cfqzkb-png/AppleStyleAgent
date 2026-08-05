#!/usr/bin/env python3
"""Generate patent claim template for automotive embedded software inventions."""

import argparse
import sys
from enum import Enum


class ClaimType(str, Enum):
    METHOD = "method"
    SYSTEM = "system"
    MEDIUM = "medium"
    VEHICLE = "vehicle"
    APPARATUS = "apparatus"


CLAIM_TEMPLATES = {
    ClaimType.METHOD: """{invention_name}的方法，其特征在于，包括：
  步骤S1：获取{input_signal}；
  步骤S2：根据{preset_condition}，对所述{input_signal}进行{processing_step}；
  步骤S3：基于处理结果，控制{actuator}执行{target_action}。""",

    ClaimType.SYSTEM: """{invention_name}的系统，其特征在于，包括：
  采集模块，用于获取{input_signal}；
  处理模块，与所述采集模块连接，用于根据{preset_condition}对所述{input_signal}进行{processing_step}；
  执行模块，与所述处理模块连接，用于根据处理结果执行{target_action}；
  其中，所述处理模块为{ecu_type}。""",

    ClaimType.APPARATUS: """{invention_name}的电子控制单元，其特征在于，包括：
  存储器，存储有计算机程序；
  处理器，与所述存储器连接，所述处理器执行所述计算机程序时实现以下步骤：
    {step_1}；
    {step_2}；
    {step_3}。""",

    ClaimType.MEDIUM: """一种计算机可读存储介质，其上存储有计算机程序，其特征在于，所述计算机程序被处理器执行时实现以下步骤：
  {step_1}；
  {step_2}；
  {step_3}。""",
}


def generate_claims(args):
    """Generate claim templates with user-provided parameters."""
    print("=" * 60)
    print(f"专利名称: {args.name}")
    print("=" * 60)
    print()

    for ct in args.types:
        t = ClaimType(ct)
        template = CLAIM_TEMPLATES.get(t)
        if not template:
            print(f"[WARN] Unknown claim type: {ct}", file=sys.stderr)
            continue
        filled = template.format(
            invention_name=args.name,
            input_signal=args.input_signal,
            preset_condition=args.condition,
            processing_step=args.processing,
            actuator=args.actuator,
            target_action=args.action,
            ecu_type=args.ecu,
            step_1=args.step1 if args.step1 else args.processing,
            step_2=args.step2 if args.step2 else f"根据{args.condition}生成控制指令",
            step_3=args.step3 if args.step3 else f"控制{args.actuator}执行{args.action}",
        )
        print(f"【{t.value.upper()} CLAIM】")
        print(filled)
        print()

    # Generate dependent claim hints
    print("【DEPENDENT CLAIM HINTS】")
    print("建议从以下角度撰写从属权利要求：")
    hints = [
        f"进一步限定所述{args.input_signal}的类型或来源",
        f"进一步限定所述{args.condition}的具体判断规则",
        f"进一步限定所述{args.processing}的具体算法或步骤",
        "增加安全性/可靠性相关的限定特征",
        "增加与AUTOSAR架构相关的软件组件配置",
        "增加功能安全（ISO 26262）相关的冗余或故障处理机制",
    ]
    for i, h in enumerate(hints, 1):
        print(f"  {i}. {h}")
    print()
    print("=" * 60)


def main():
    parser = argparse.ArgumentParser(
        description="Generate patent claim templates for automotive embedded software"
    )
    parser.add_argument("--name", "-n", required=True, help="发明名称 (Invention name)")
    parser.add_argument("--input-signal", "-i", default="传感器信号", help="输入信号/数据")
    parser.add_argument("--condition", "-c", default="预设条件", help="预设条件/判断规则")
    parser.add_argument("--processing", "-p", default="数据处理", help="处理/运算步骤")
    parser.add_argument("--actuator", "-a", default="执行器", help="执行器/输出单元")
    parser.add_argument("--action", "-o", default="目标操作", help="目标控制操作")
    parser.add_argument("--ecu", "-e", default="电子控制单元ECU", help="ECU类型")
    parser.add_argument("--step1", help="从属步骤1")
    parser.add_argument("--step2", help="从属步骤2")
    parser.add_argument("--step3", help="从属步骤3")
    parser.add_argument(
        "--types", "-t", nargs="+",
        default=["method", "system"],
        choices=[t.value for t in ClaimType],
        help="权利要求类型"
    )
    args = parser.parse_args()
    generate_claims(args)


if __name__ == "__main__":
    main()
