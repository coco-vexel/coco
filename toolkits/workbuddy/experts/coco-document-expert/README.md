# Coco 文档专家

在 WorkBuddy 桌面端召唤 Coco 文档专家，加入 DOCX、XLSX 或 PPTX 附件，再直接描述需求。读取和定位结果在对话里回答。修改成功后返回可编辑副本。

| 格式 | 支持的读取和编辑 |
| --- | --- |
| Word | 浏览正文、表格内段落及页眉页脚，定位原文，替换指定段落的文字、新增相邻段落或批量校对全文错别字 |
| Excel | 查看工作表、区域、单元格值和公式，更新非公式单元格，按条件给指定范围的行填色 |
| PowerPoint | 查看幻灯片、文字、表格和备注，定位并替换指定文本形状里的文字 |

包内技能以 JSON 接收 WorkBuddy 当前模型提供的文档操作计划。Coco 校验附件版本、操作和目标，改写副本并返回文件路径。包内带有 Coco Office SDK 1.0.16，使用 WorkBuddy 自带的 Electron 或托管运行时。用户无需另配模型、系统 Node、SDK 或 Coco 连接器。文档读取结果可用于 WorkBuddy 当前对话中的模型处理。

全文校对按文本大小分块读取 Word，由 WorkBuddy 当前模型提交一份替换计划。Coco 校验附件和匹配范围，批量改写并校验段落，返回实际修改次数和一份副本。

## 获取

在 WorkBuddy 桌面端打开「专家·技能·连接器 → 专家」，搜索「Coco 文档专家」，选择「召唤专家」。[专家市场说明](https://open.workbuddy.cn/docs/expert)

仓库保留 [0.4.1 原始安装包](0.4.1/coco-document-expert-0.4.1.zip)，SHA-256 为 `d2b3fac5049f5b89634744f6d73453b3c8d41c0170e708c98ecc9d9900c4e318`。

## 从源码打包

在此目录用 Node.js 22.12 或更新版本运行：

```sh
npm ci
npm run build
```

构建从 npm 安装锁定的公开 SDK 和打包依赖，生成 `dist/coco-document-expert-0.4.1.zip` 和 `dist/local-marketplace/`。也可用 `npm run build -- /path/to/output` 指定其他输出目录。安装包根目录包含专家定义、内置技能、运行脚本和依赖许可。

`src/` 是 Word、Excel、PowerPoint 的执行器源码。`agents/` 和 `skills/` 定义 WorkBuddy 的专家入口与调用流程。`build.mjs` 复用仓库的 Coco 品牌图标与 SDK 的许可文件。
