# Smith Web

Smith 的浏览器工作台。打开网页就能在本地演示里制定计划、回答提问、审批写文件。也可以保存多家模型提供方，在同一段对话里切换服务和模型。[打开工作台](https://shalom-lab.github.io/smith-web/)

## 第一次使用

1. 点 **创建文件**，编辑输入框里的路径和内容，发送消息。
2. 查看 Smith 发起的 `write_file` 请求，核对预览并批准。在 **工作区文件** 里打开刚写入的文件。你也可以手工编辑或导入 UTF-8 文本，每个文件上限 1 MiB。
3. 打开 **连接设置 → 添加提供方**，选 OpenAI、DeepSeek、OpenRouter 预设，或为自定义服务填写名称和 API 根地址。填入该服务的 API Key，点 **获取模型**，搜索并勾选你想在聊天菜单里看到的模型。目录没有列出的私有部署别名可通过 **手动添加模型** 填入。
4. 在连接设置里选一个默认模型。输入框下方的 **切换模型** 可以让当前对话跟随默认设置，或固定到具体的「提供方 · 模型」。例如 A 和 B 都有 `chat` 时，固定为「A · chat」的对话会继续使用 A，即使全局默认已改为 B。
5. 切到 B 后，从下一次请求起，Smith 会把这段对话所需的上下文发给 B，用 B 的密钥调用模型。切换和刷新都会保留原对话。如果固定的提供方被删除，这段对话会提示你重新选择。选择 **Smith Local** 可以返回本地演示。

默认工作区在浏览器 IndexedDB 中保存虚拟文件。要直接读写电脑上的项目，在 **工作区文件 → 打开本地文件夹** 中选择目录，会为该目录创建新对话；在这个对话里点 **新对话** 可继续使用同一个目录。**返回浏览器工作区** 可回到默认的草稿空间。目录选择需要支持 File System Access 选择器的浏览器和 HTTPS 或 localhost。浏览器也可仅使用虚拟工作区。

同一工作区的对话共享文件，各自保有独立的笔记与历史。刷新后恢复原工作区和待审批操作；如果权限失效，在文件面板点 **重新连接文件夹**。浏览器单独保存目录句柄，写入的正文直接保存在所选文件夹。清除站点数据会清除虚拟文件、会话及句柄记录。文件编辑器中尚未保存的修改可在页面打开期间切换工作区后继续编辑，刷新前需要先保存。

在桌面，点工作台左上角的面板按钮可收起或展开左侧栏。打开 **工作区文件** 后，宽屏可以在右侧看文件、在中间继续对话。浏览器会记住桌面的栏位选择；窄屏会用抽屉展示文件。选中文件后，**保存文件** 会把修改写入工作区，**下载到本机** 会将编辑器当前的内容导出为 UTF-8 文件，保留文件名和扩展名。

点击侧栏对话旁的 **⋯**，可以直接重命名、清空或删除该对话，同时继续查看当前对话。点击顶部标题也能管理当前对话。**清空历史** 保留模型选择、计划和会话笔记。**删除对话** 同时移除该会话的计划和笔记。清空和删除都需要确认。

未发送的草稿按标签页和对话分别保存在 `sessionStorage`。在同一标签页切换对话或刷新可以继续编辑。模型回复达到输出上限时，可以复制已生成的部分，或点 **继续生成** 接着写。工具写入中断后，点击 **核实写入结果** 查询执行状态。工具确认尚未完成时才会显示 **重新执行**。

点击输入框下的 **上下文** 可查看最近一次模型请求的构成、占比、回复预留和剩余空间。运行时会更新当前会话的快照，刷新后仍可查看。新对话或编辑草稿时显示 **待发送估算**，由内核在本机按当前模型和历史试算。Web 的上下文预算为 32,768 个 UTF-8 字节，包含 4,096 字节回复预留。此处的字节数用于本地预算管理，模型提供方另行统计实际 token。

OpenAI 预设使用 Responses，DeepSeek 和 OpenRouter 预设使用 Chat Completions，自定义服务可指定协议。服务需要支持浏览器跨域访问。**验证目录并保存** 只调用 `GET /models`。要实际检查某个模型，在 **模型选项** 中选中它，点击 **测试文本生成**。此测试通过 Smith 内核向所选协议发起一次独立的生成请求，可能产生费用。对于仅支持文本生成的模型，可以勾选 **仅文本（关闭工具）**。

## 密钥与部署

Pages 负责分发静态网页。选择远程模型后，浏览器直接向对应提供方发请求。Smith 的 `ProviderManager` 在 IndexedDB 保存提供方目录和默认选择，会话持久化提供方 ID 和模型名。API Key 保存在本浏览器的 `localStorage`，设置页可更换或清除单个提供方的密钥。

| 存储键 | 内容 |
| --- | --- |
| `<providerId>-smith-web-key-` + `encodeURIComponent(endpoint)` | 新提供方的密钥，同时绑定提供方 ID 和规范化 API 根地址 |
| `openai-smith-web-config` | 旧版配置，含 `endpoint`、`modelName`，升级时用于离线迁移 |
| `openai-smith-web-key` | 旧版官方 OpenAI 端点的密钥，也支持首次打开前预先写入 |
| `openai-smith-web-key:` + `encodeURIComponent(endpoint)` | 旧版自定义端点的密钥，迁移后旧会话可以继续使用原配置 |

可以在设置里填写密钥，也可以预先写入与提供方匹配的存储键，启动时会自动读取。GitHub Pages 上同一 `owner.github.io` 域名的各项目共享浏览器源。自行部署到专用域名可获得独立的站点存储空间。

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
