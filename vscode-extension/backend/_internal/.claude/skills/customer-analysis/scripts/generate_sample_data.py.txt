"""生成示例销售数据用于测试客户分析脚本。"""
import pandas as pd
from datetime import datetime, timedelta
import random
import argparse

SALESPERSONS = ["张三", "李四", "王五", "赵六"]
CUSTOMERS = ["华为技术", "阿里巴巴", "腾讯科技", "字节跳动", "小米集团",
             "京东集团", "宁德时代", "比亚迪", "美团", "拼多多",
             "中国移动", "中国电信", "中兴通讯", "浪潮信息", "中科曙光"]
REGIONS = ["华东", "华南", "华北", "华中", "西南", "西北"]
PRODUCTS = ["服务器A100", "存储系统S1", "交换机X3", "防火墙F5",
            "数据库D1", "中间件M2", "云平台C1", "AI芯片T1"]

def generate():
    parser = argparse.ArgumentParser(description="生成示例销售数据")
    parser.add_argument("-o", "--output", default="示例销售数据.xlsx")
    parser.add_argument("--records", type=int, default=200)
    args = parser.parse_args()

    records = []
    sp_customers = {}
    for sp in SALESPERSONS:
        sp_customers[sp] = random.sample(CUSTOMERS, random.randint(4, 8))

    for _ in range(args.records):
        sp = random.choice(SALESPERSONS)
        customer = random.choice(sp_customers[sp])
        date = start_2025 + timedelta(days=random.randint(0, 730))
        
        records.append({
            "出库日期": date.strftime("%Y-%m-%d"),
            "单据号": f"INV-{random.randint(10000,99999)}",
            "客户集团名称": customer,
            "业务员": sp,
            "大区": random.choice(REGIONS),
            "重分类三级": random.choice(PRODUCTS),
            "数量": random.randint(1, 50),
            "销售收入": round(random.uniform(1000, 500000), 2),
        })

    df = pd.DataFrame(records)
    df.to_excel(args.output, index=False)
    print(f"[OK] 已生成 {args.records} 条示例数据 -> {args.output}")
    print(f"  业务员: {', '.join(SALESPERSONS)}")
    print(f"  客户数: {df['客户集团名称'].nunique()}")
    print(f"  年份范围: {df['出库日期'].str[:4].min()}-{df['出库日期'].str[:4].max()}")

if __name__ == "__main__":
    start_2025 = datetime(2025, 1, 1)
    end_2026 = datetime(2026, 12, 31)
    generate()
