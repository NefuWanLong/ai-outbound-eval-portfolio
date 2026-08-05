# Findings

## 2026-08-05

- planning-with-files Skill 文件在项目目录内不存在，已使用全局路径 `/app/apps/agent/.claude/skills/planning-with-files/SKILL.md`。
- 当前用户需求包含两项现成能力集成：登录认证与权限控制，应通过系统 workflow/API 完成。
- prompt 调试平台需求尚未细化；后续如果涉及保存 prompt、调试会话、执行记录、团队共享或管理员查看，必须使用 `nextjs-fullstack` + 火山云 Supabase 数据库/Storage。
- 已确认 MVP 为 Prompt 评测/回归测试平台：Prompt 与 Dataset 独立；Dataset 由 JSON case + CSV 标签组成；模型输出 goodcase/badcase 后与 CSV `case_category` 对比。
- 用户已选择正式视觉方向为方案 2：AI 工具风。正式页面应使用更轻、更现代的视觉表现：渐变背景、圆角卡片、大面积留白、突出 Prompt 编辑与模型运行体验。
