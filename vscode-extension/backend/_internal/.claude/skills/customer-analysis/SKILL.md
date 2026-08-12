---
name: customer-analysis
description: >
  Sales customer analysis for year-over-year comparison (2025 vs 2026). Use when the user needs to:
  (1) analyze each salesperson's new customers, lost customers, and revenue contribution per salesperson;
  (2) list each salesperson's sales regions and core products;
  (3) process Excel sales data with columns requiring specific field mapping.
  Triggered by requests about 客户分析, 新客分析, 流失客, 业务人员销售统计, or year-over-year customer comparison.
---

# 客户年度对比分析 (Customer Year-over-Year Analysis)

分析每位业务人员 2026 年相对于 2025 年的客户变动情况、区域覆盖和核心单品。

## 数据列映射

源数据表格中粉色标记的列，对应以下映射关系：

| 表格列名 | 映射含义 | 用途 |
|---------|---------|------|
| 出库日期 | 销售日期 | 判断年份归属 (2025/2026) |
| 销售收入 | 销售额 | 计算金额指标 |
| 客户集团名称 | 客户名称 | 识别客户身份 |
| 业务员 | 业务人员 | 按人分组统计 |
| 大区 | 客户所在区域 | 区域分布分析 |
| 重分类三级 | 单品名称 | 核心产品分析 |

其他列（如单据号、数量等）可保留但不参与核心分析。

## 分析流程

### Step 1: 读取与清洗数据

使用 pandas 读取 Excel 文件：

```python
import pandas as pd

df = pd.read_excel("数据文件.xlsx")

# 列重命名
df = df.rename(columns={
    "出库日期": "销售日期",
    "销售收入": "销售额",
    "客户集团名称": "客户名称",
    "大区": "客户区域",
    "重分类三级": "单品名称",
})

# 解析日期并提取年份
df["销售日期"] = pd.to_datetime(df["销售日期"])
df["年份"] = df["销售日期"].dt.year

# 只分析 2025 和 2026
df = df[df["年份"].isin([2025, 2026])]
```

### Step 2: 按业务员分组分析

对每位业务人员分别执行以下分析：

#### A. 新客户分析（2026年新增）

> 定义：在 2026 年有销售记录，但在 2025 年没有任何销售的客户。

```python
def get_new_customers(group):
    customers_2025 = set(group.loc[group["年份"] == 2025, "客户名称"])
    customers_2026 = set(group.loc[group["年份"] == 2026, "客户名称"])
    return customers_2026 - customers_2025
```

输出：
- **新客户名单**：客户名称列表
- **新客户数量**：名单长度
- **新客户贡献销售额占比**：新客户销售额之和 ÷ 该业务员 2026 年总销售额 × 100%

#### B. 流失客户分析（2025年有、2026年无）

> 定义：在 2025 年有销售记录，但在 2026 年没有任何销售的客户。

```python
def get_lost_customers(group):
    customers_2025 = set(group.loc[group["年份"] == 2025, "客户名称"])
    customers_2026 = set(group.loc[group["年份"] == 2026, "客户名称"])
    return customers_2025 - customers_2026
```

输出：
- **流失客户名单**：客户名称列表
- **流失客户数量**：名单长度

#### C. 区域与核心单品分析

```python
# 各业务员覆盖的区域
regions = group[group["年份"] == 2026]["客户区域"].unique()

# 各业务员的核心单品（按销售额排序取 top N）
top_products = (
    group[group["年份"] == 2026]
    .groupby("单品名称")["销售额"]
    .sum()
    .sort_values(ascending=False)
    .head(5)
)
```

输出：
- **覆盖区域列表**
- **核心单品 Top 3-5（按销售额降序）**

### Step 3: 汇总输出

为每位业务人员生成一个汇总 DataFrame 或分节报告：

```python
summary_rows = []

for salesperson, group in df.groupby("业务员"):
    new = get_new_customers(group)
    lost = get_lost_customers(group)
    sales_2026 = group[group["年份"] == 2026]
    total_2026 = sales_2026["销售额"].sum()
    new_revenue = sales_2026[sales_2026["客户名称"].isin(new)]["销售额"].sum()
    regions = sales_2026["客户区域"].unique()
    top_products = (
        sales_2026.groupby("单品名称")["销售额"]
        .sum().sort_values(ascending=False).head(3)
    )

    summary_rows.append({
        "业务员": salesperson,
        "新客户数量": len(new),
        "新客户名单": "、".join(sorted(new)) if new else "无",
        "新客户销售额占比": f"{new_revenue / total_2026 * 100:.1f}%" if total_2026 > 0 else "0%",
        "流失客户数量": len(lost),
        "流失客户名单": "、".join(sorted(lost)) if lost else "无",
        "覆盖区域": "、".join(sorted(regions)),
        "核心单品(Top3)": "、".join(top_products.index.tolist()),
    })

summary_df = pd.DataFrame(summary_rows)
summary_df.to_excel("客户分析结果汇总.xlsx", index=False)
```

### Step 4: 表格数据粉色标注处理

如需要输出到 Excel 并标注粉色：

```python
from openpyxl import load_workbook
from openpyxl.styles import PatternFill

pink_fill = PatternFill(start_color="FFC0CB", end_color="FFC0CB", fill_type="solid")

# 写入数据后标注特定列为粉色
wb = load_workbook("客户分析结果汇总.xlsx")
ws = wb.active

# 标注表头行（第1行）所有列为粉色
for col in range(1, ws.max_column + 1):
    ws.cell(row=1, column=col).fill = pink_fill

wb.save("客户分析结果汇总.xlsx")
```

## 完整脚本

See `scripts/analyze_customers.py` for a reusable script that packages all the above steps. Pass the input file path as argument:

```powershell
python scripts/analyze_customers.py -i "数据文件.xlsx" -o "客户分析结果汇总.xlsx"
```

## 注意事项

- 确保 Excel 文件中的列名与映射表完全一致（含空格）
- 日期列必须是可解析的日期格式
- 同一业务员在同一年的同一客户有多条销售记录时，去重逻辑只考虑"是否有销售"，多个金额会自动汇总
- 销售日期中的年份以实际自然年为准
