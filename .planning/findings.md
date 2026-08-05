# Findings

## 2026-08-05

- planning-with-files Skill 文件在项目目录内不存在，已使用全局路径 `/app/apps/agent/.claude/skills/planning-with-files/SKILL.md`。
- 当前用户需求包含两项现成能力集成：登录认证与权限控制，应通过系统 workflow/API 完成。
- prompt 调试平台需求尚未细化；后续如果涉及保存 prompt、调试会话、执行记录、团队共享或管理员查看，必须使用 `nextjs-fullstack` + 火山云 Supabase 数据库/Storage。
- 已确认 MVP 为 Prompt 评测/回归测试平台：Prompt 与 Dataset 独立；Dataset 由 JSON case + CSV 标签组成；模型输出 goodcase/badcase 后与 CSV `case_category` 对比。
- Model 平台接入采用 OpenAI 兼容协议统一调用 Claude/Codex：`MODEL_BASE_URL=https://model.zhenguanyu.com/v1`，密钥通过服务端 `MODEL_API_KEY` 注入，前端不暴露 key。
