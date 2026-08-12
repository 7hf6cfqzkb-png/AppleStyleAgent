// 在浏览器控制台（F12 → Console）粘贴以下代码即可弹出选择框：

__triggerAskUser(
  '选择一种实现方案',
  [
    { label: '方案 A：异步消息队列', description: '使用 RabbitMQ 解耦服务，吞吐量高，但运维复杂' },
    { label: '方案 B：gRPC 直连', description: '低延迟，强类型，适合内部微服务调用' },
    { label: '方案 C：WebSocket 长连接', description: '实时双向通信，适合需要推送的场景' },
  ],
  false
)

// multi_select 版本（多选）:
__triggerAskUser(
  '选择需要安装的依赖',
  [
    { label: 'Redis', description: '缓存 & 消息队列' },
    { label: 'PostgreSQL', description: '主数据库' },
    { label: 'ElasticSearch', description: '全文搜索' },
    { label: 'Prometheus', description: '监控指标采集' },
  ],
  true
)
