#!/usr/bin/env python3
"""Generate software specification (说明书) template for soft copyright registration."""

import argparse
import sys
from datetime import date


def generate_spec(args):
    """Generate specification document template."""
    today = date.today()
    
    print("=" * 60)
    print(f"软件名称: {args.name} {args.version}")
    print(f"分类号: {args.class_code}")
    print(f"生成日期: {today}")
    print("=" * 60)
    print()
    print(f"【{args.name} {args.version} 软件说明书】")
    print()
    print("第一章 引言")
    print("=" * 40)
    print()
    print("1.1 编写目的")
    print("-" * 20)
    print(f"本文档为《{args.name} {args.version}》的软件说明书，")
    print(f"旨在描述该软件的总体架构、功能模块以及运行流程，")
    print("作为软件著作权登记申请中的鉴别材料之一。")
    print()
    print("1.2 软件概述")
    print("-" * 20)
    print(f"{args.overview}")
    print()
    print("1.3 术语和缩写")
    print("-" * 20)
    terms = args.terms.split(",") if args.terms else []
    if terms:
        for t in terms:
            t = t.strip()
            if ":" in t:
                abbr, full = t.split(":", 1)
                print(f"  {abbr.strip()}: {full.strip()}")
    else:
        print("  （请补充本软件涉及的专业术语和缩写列表）")
    print()
    print()
    print("第二章 软件总体说明")
    print("=" * 40)
    print()
    print("2.1 软件功能")
    print("-" * 20)
    funcs = args.functions.split(",") if args.functions else []
    for i, f in enumerate(funcs, 1):
        print(f"  ({i}) {f.strip()}")
    print()
    print("2.2 运行环境")
    print("-" * 20)
    print(f"  硬件平台: {args.hardware}")
    print(f"  软件环境: {args.software_env}")
    print(f"  通信接口: {args.comm_interfaces}")
    print()
    print("2.3 软件架构")
    print("-" * 20)
    arch = args.architecture.split(",") if args.architecture else []
    if arch:
        for i, layer in enumerate(arch, 1):
            indent = "  "
            print(f"{indent}第{i}层: {layer.strip()}")
    else:
        print("  （请补充软件层次结构和模块划分说明）")
    print()
    print()
    print("第三章 功能模块说明")
    print("=" * 40)
    print()
    mods = args.modules.split(",") if args.modules else []
    for i, m in enumerate(mods, 1):
        print(f"3.{i} {m.strip()}模块")
        print("-" * 20)
        print(f"  功能描述：负责{m.strip()}相关功能。")
        print("  处理流程：")
        print("    Step 1: 接收输入数据")
        print("    Step 2: 数据处理与判断")
        print("    Step 3: 输出控制指令")
        print()
    print()
    print("第四章 测试和维护")
    print("=" * 40)
    print()
    print(f"4.1 测试环境")
    print(f"  测试平台: {args.test_platform}")
    print(f"  测试工具: {args.test_tools}")
    print()
    print("4.2 维护说明")
    print(f"  本软件可通过{args.update_method}方式进行更新维护。")
    print()
    print()
    print("— 文档结束 —")
    print(f"（建议实际提交时扩充至 15-60 页，并补充架构图和流程图）")


def main():
    parser = argparse.ArgumentParser(
        description="生成软著说明书模板 (Software Specification Template)"
    )
    parser.add_argument("--name", "-n", required=True, help="软件名称")
    parser.add_argument("--version", "-v", default="V1.0", help="版本号")
    parser.add_argument("--class-code", "-c", default="30200", help="软件分类代码")
    parser.add_argument("--overview", "-o", default="本软件为汽车嵌入式领域专用软件。", help="软件概述")
    parser.add_argument("--hardware", default="车规级微控制器(如Infineon TC3xx/NXP S32K)", help="硬件平台")
    parser.add_argument("--software-env", default="FreeRTOS/AUTOSAR OS", help="软件环境")
    parser.add_argument("--comm-interfaces", default="CAN/CAN-FD/LIN/以太网", help="通信接口")
    parser.add_argument("--functions", default="", help="功能列表(逗号分隔)")
    parser.add_argument("--architecture", default="", help="软件架构分层(逗号分隔)")
    parser.add_argument("--modules", default="", help="主要模块(逗号分隔)")
    parser.add_argument("--terms", default="", help="术语(逗号分隔,格式:缩写:全称)")
    parser.add_argument("--test-platform", default="HIL仿真测试平台", help="测试平台")
    parser.add_argument("--test-tools", default="CANoe/vTESTstudio/INCA", help="测试工具")
    parser.add_argument("--update-method", default="UDS诊断服务/OTA远程升级", help="更新方式")
    args = parser.parse_args()
    generate_spec(args)


if __name__ == "__main__":
    main()
