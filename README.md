# Smith Web

Smith 的浏览器工作台。打开网页就能在本地演示里制定计划、回答提问、审批写文件。想用自己的模型时，在侧栏打开 **连接设置**，填写 API 根地址、模型名和 API Key。[打开工作台](https://shalom-lab.github.io/smith-web/)

## 第一次使用

1. 点 **创建文件**，编辑输入框里的路径和内容，发送消息。
2. 查看 Smith 发起的 `write_file` 请求，核对预览并批准。在 **工作区文件** 里打开刚写入的文件。你也可以手工编辑或导入 UTF-8 文本，每个文件上限 1 MiB。
3. 需要接入远程模型时，填写一个支持 OpenAI Chat Completions、流式响应和工具调用的服务。它需要允许来自本站的浏览器跨域请求。
4. 输入框下方可以为当前对话指定模型、跟随默认模型，或者切回 **Smith Local**。更换模型后可以继续同一段对话。远程服务地址由浏览器全局设置管理，更换后，后续远程请求的上下文会发往新地址。

浏览器通过 IndexedDB 保存会话、计划、笔记、诊断日志和虚拟文件。各会话共用此站点的工作区文件，笔记和历史按会话隔离。刷新后可以继续对话，也可以恢复尚待确认的工具审批。清除站点数据会移除本地记录。

## 密钥与部署

Pages 只提供静态网页。选择远程模型后，浏览器直接向配置的端点发请求。本地演示使用确定性的工具示例，运行期间无需模型服务。模型设置和密钥保存在这个站点的 `localStorage`，适合个人浏览器使用。

| 存储键 | 内容 |
| --- | --- |
| `openai-smith-web-config` | JSON 对象，包含 `endpoint`、`modelName` |
| `openai-smith-web-key` | 默认端点 `https://api.openai.com/v1` 的密钥 |
| `openai-smith-web-key:` + `encodeURIComponent(endpoint)` | 指定兼容端点的专属密钥，使用规范化后的完整根地址 |

设置面板可清除当前服务的密钥。GitHub Pages 上同一 `owner.github.io` 域名的各项目共享浏览器源。自行部署到专用域名可获得独立的站点存储空间。

## 本地开发

需要 Git 和 Node.js 22.16 或更高版本。应用运行在支持 IndexedDB 和 Web Locks 的现代浏览器里，本地开发可使用 localhost。

```sh
git clone --recurse-submodules https://github.com/shalom-lab/smith-web.git
cd smith-web
npm ci
npm run dev
```

开发服务器输出的地址包含 `/smith-web/`。已有克隆可用 `git submodule update --init --recursive` 补齐内核。

```sh
npm run build
npm run test:browser
npm run preview
```

浏览器测试使用本机 Chrome 或 Edge、临时浏览器配置和模拟模型端点。可用 `SMITH_TEST_CHROMIUM` 指定浏览器可执行文件。向 `main` 推送会触发 Actions 构建、运行浏览器验收并发布 `dist/`。[部署工作流](.github/workflows/pages.yml)

## 与 Smith 内核的关系

| 位置 | 职责 |
| --- | --- |
| [vendor/smith](https://github.com/shalom-lab/Smith) | 通过 Git 子模块锁定内核版本，由 npm workspace 解析 `smith-agent-harness`。提供运行循环、Session、EventBus、工具审批、持久化和模型适配器 |
| [src/host.ts](src/host.ts) | 组装浏览器宿主，注入 IndexedDB、模型和工具授权。Web 文件面板与文件工具使用同一个 `StorageWorkspaceFiles` 实例 |
| [src/useChat.ts](src/useChat.ts) | 通过 `smith.open` 启动和恢复执行，订阅 EventBus 驱动增量输出，通过会话管理器切换模型 |
| [src/App.tsx](src/App.tsx) · [src/Panels.tsx](src/Panels.tsx) | 对话、互动提问、审批、模型设置和文件编辑界面 |

升级内核时，在 `vendor/smith` 检出需要的 Smith 提交，重新构建、验收，将新的子模块指针提交到本仓库。
