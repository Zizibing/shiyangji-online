# 食养记 · 在线版（前端 + 智能体后端）

一个可直接部署到 Render 的 Node 服务：构建时拉取前端静态资源到 `dist`，运行时提供 `/api/config`、`/api/chat`（SSE 转发扣子智能体）、`/api/estimate`。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `COZE_BOT_ID` | 扣子智能体 Bot ID（必填） |
| `COZE_API_TOKEN` | 扣子个人访问令牌（必填） |
| `COZE_API_BASE` | 默认 `https://api.coze.cn` |
| `ADMIN_KEY` | 可选，后台管理密钥 |

## 部署

1. 在 Render 新建 Blueprint，选择本仓库，Render 会读取 `render.yaml`。
2. 填入 `COZE_BOT_ID` 和 `COZE_API_TOKEN`，等待构建完成。
3. 访问 `https://<服务名>.onrender.com/api/health`，返回 `mode: "live"` 即接入成功。

> 仓库不包含任何密钥；请勿把令牌写进代码或提交到 Git。
