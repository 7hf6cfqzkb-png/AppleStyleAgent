"""
客户年度对比分析脚本
分析每位业务人员 2026 vs 2025 的客户变动、区域和核心单品。

用法:
    python analyze_customers.py -i "数据文件.xlsx" -o "结果输出.xlsx"
    python analyze_customers.py -i "数据文件.xlsx" -o "结果输出.xlsx" --top-n 5
"""

import argparse
import sys

import pandas as pd
from openpyxl import load_workbook
from openpyxl.styles import PatternFill


# 列映射常量
COLUMN_MAP = {
    "出库日期": "销售日期",
    "销售收入": "销售额",
    "客户集团名称": "客户名称",
    "大区": "客户区域",
    "重分类三级": "单品名称",
}

PINK_FILL = PatternFill(start_color="FFC0CB", end_color="FFC0CB", fill_type="solid")


def load_and_prepare(input_path: str) -> pd.DataFrame:
    """读取 Excel 并做列映射、日期解析、年份提取。"""
    df = pd.read_excel(input_path)

    # 原始数据中同时存在"客户名称"(联系人)和"客户集团名称"(集团名称)两列，
    # 映射"客户集团名称"->"客户名称"前需先移除原有的"客户名称"列，避免列名重复
    if "客户名称" in df.columns and "客户集团名称" in df.columns:
        df = df.drop(columns=["客户名称"])

    required = list(COLUMN_MAP.keys()) + ["业务员"]
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(f"[ERROR] 缺少必要列: {missing}")

    df = df.rename(columns=COLUMN_MAP)
    df["销售日期"] = pd.to_datetime(df["销售日期"])
    df["年份"] = df["销售日期"].dt.year
    df = df[df["年份"].isin([2025, 2026])].copy()
    return df


def analyze_salesperson(group: pd.DataFrame) -> dict:
    """对单个业务员的数据进行分析，返回汇总行。"""
    customers_2025 = set(group.loc[group["年份"] == 2025, "客户名称"])
    customers_2026 = set(group.loc[group["年份"] == 2026, "客户名称"])

    new_customers = customers_2026 - customers_2025
    lost_customers = customers_2025 - customers_2026

    sales_2026 = group[group["年份"] == 2026]
    total_2026 = sales_2026["销售额"].sum()

    new_revenue = sales_2026[sales_2026["客户名称"].isin(new_customers)]["销售额"].sum() if new_customers else 0.0
    new_revenue_pct = f"{new_revenue / total_2026 * 100:.1f}%" if total_2026 > 0 else "0%"

    regions = sales_2026["客户区域"].dropna().unique()

    return {
        "新客户数量": len(new_customers),
        "新客户名单": "、".join(sorted(new_customers)) if new_customers else "无",
        "新客户销售额占比": new_revenue_pct,
        "流失客户数量": len(lost_customers),
        "流失客户名单": "、".join(sorted(lost_customers)) if lost_customers else "无",
        "覆盖区域": "、".join(sorted(regions)) if len(regions) else "无",
    }


def run_analysis(df: pd.DataFrame, top_n: int = 3) -> pd.DataFrame:
    """按业务员分组执行分析，返回汇总 DataFrame。"""
    rows = []
    for salesperson, group in sorted(df.groupby("业务员")):
        base = {"业务员": salesperson}
        result = analyze_salesperson(group)

        sales_2026 = group[group["年份"] == 2026]
        top_products = (
            sales_2026.groupby("单品名称")["销售额"]
            .sum()
            .sort_values(ascending=False)
            .head(top_n)
        )
        base["核心单品(Top N)"] = "、".join(top_products.index.tolist()) if not top_products.empty else "无"
        base.update(result)
        rows.append(base)

    return pd.DataFrame(rows)


def apply_pink_header(output_path: str):
    """为 Excel 表头行添加粉色背景。"""
    wb = load_workbook(output_path)
    ws = wb.active
    for col in range(1, ws.max_column + 1):
        cell = ws.cell(row=1, column=col)
        cell.fill = PINK_FILL
    wb.save(output_path)


def main():
    parser = argparse.ArgumentParser(description="客户年度对比分析")
    parser.add_argument("-i", "--input", required=True, help="输入 Excel 文件路径")
    parser.add_argument("-o", "--output", default="客户分析结果汇总.xlsx", help="输出 Excel 文件路径")
    parser.add_argument("--top-n", type=int, default=3, help="核心单品 Top N (默认 3)")
    args = parser.parse_args()

    print(f"[INFO] 读取数据: {args.input}")
    df = load_and_prepare(args.input)

    print(f"[INFO] 数据范围: {df['年份'].min()}-{df['年份'].max()}, "
          f"{df['业务员'].nunique()} 位业务员, "
          f"{df['客户名称'].nunique()} 个客户")

    print("[INFO] 正在分析...")
    result = run_analysis(df, top_n=args.top_n)

    print(f"[INFO] 写入结果: {args.output}")
    result.to_excel(args.output, index=False)
    apply_pink_header(args.output)

    print("[OK] 分析完成！")
    print("[SUMMARY]")
    print(f"  总业务员数: {len(result)}")
    print(f"  有新客户的业务员: {(result['新客户数量'] > 0).sum()}")
    print(f"  有流失客户的业务员: {(result['流失客户数量'] > 0).sum()}")
    print(f"  结果已保存至: {args.output}")


if __name__ == "__main__":
    main()

