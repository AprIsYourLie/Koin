# 明细折叠与定向更正 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan inline. Steps use checkbox syntax for tracking.

**Goal:** 支持明细按天/月折叠、窗口底边留白，以及保留本机修改的定向分类更正。

**Architecture:** 沿用 Details 的日期分组及本地状态；折叠不改变筛选或合计。导入只允许更正类别、用途备注和来源凭证，逐条比较基准并跳过冲突；普通导入仍保留重复记录。

**Tech Stack:** React / TypeScript / Vite / Tauri，沿用现有依赖。

**Spec:** 用户本轮请求及当前 AGENTS.md；底部固定留白 14px，月份/日期可单独或批量折叠，定位自动展开目标。

## Global Constraints

- 私人账单及更正文件保存在记账目录，不能进入源码。
- 更正不得改变金额、类型、日期、计入状态、标签或关联。
- 整本备份保存原始现状；软件目录只保存软件。临时验证材料结束清理。

## Review Focus

- 折叠后的日期定位和关联跳转仍能展开并显示目标。
- 折叠不改变净消费、搜索匹配数量或批量操作范围。
- 本机后来补充的名称或类别优先，定向更正应报告冲突。
- 重复更正不重复添加记录或来源；禁止更正金额等未授权字段。
- 400px、150% 字号、键盘操作和固定标题可用。

### Task 1: 安全更正导入
- [x] 在 tests/bill-model.test.mjs 添加保护修改、重复应用、冲突和字段验证的回归测试，确认失败。
- [x] app/billModel.ts 扩展 ImportPreview，验证更正并提供应用函数；app/KoinApp.tsx 预览更正和冲突数量并在提交时重查。
- [x] 执行模型测试、类型检查与界面导入检查。

### Task 2: 明细折叠和底边
- [x] app/KoinApp.tsx 给月份和日期增加无障碍折叠按钮；工具栏增加批量折叠，定位时展开。
- [x] app/globals.css 加固定底边留白和折叠按钮样式，保持已有布局。
- [x] 用隔离浏览器和虚构账单检查折叠、定位、选择和小窗口。

### Task 3: 分类整理与交付
- [x] 根据当前账本、建行原件及用户答复生成定向更正；保留原始 ID，仅新增未出现的银行收入。
- [x] 核对原字段保护、总额与重复导入，再构建新版并复制到约定的软件目录。
