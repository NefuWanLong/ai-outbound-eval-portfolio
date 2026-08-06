# Findings

## 2026-08-05

- planning-with-files Skill 文件在项目目录内不存在，已使用现有 `.planning` 文件继续执行规划流程。
- 当前平台定位已收敛为 Prompt 评测/回归测试平台，且运行结果必须可追溯到 prompt 版本、Dataset、Provider 与 Model。
- 已确认 Dataset、JSON case、CSV 答案、Provider、运行方式、版本和对比逻辑；CSV 采用 `description` 作为正确答案，`case_category` 作为 goodcase/badcase 标签。
- Model 平台接入采用 OpenAI 兼容协议统一调用 Claude/Codex：`MODEL_BASE_URL=https://model.zhenguanyu.com/v1`，密钥通过服务端 `MODEL_API_KEY` 注入，前端不暴露 key。
- 运行结果展示建议采用“运行历史列表 + 运行详情页 + case 明细表”的结构，并在工作台保留最近运行入口，便于跑完后立即查看模型、版本和评分细节。
- 需要新增多模型多 Prompt 版本对比能力：选择多个 Prompt Version + 多个模型，在同一个 Dataset 上按历史 Run 汇总准确率矩阵，并支持 case 级差异分组。
- 对比能力应优先复用已保存的 Run / Run Items，避免在对比页面触发新的模型调用；缺少运行记录的组合显示为“未运行”。
