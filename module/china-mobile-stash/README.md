# 中国移动 Hark 融合版 · Stash 迁移包

这是把 `Aswoth/Egern--Widget` 的 Hark v23 中国移动组件数据层迁移到 Stash 的版本。

## 文件

- `china-mobile-stash.stoverride`：Stash 覆写配置，包含 Tile、HTTP 请求/响应捕获、MITM 域名和 20 分钟 Cron。
- `scripts/china-mobile-hark-stash.js`：Stash JavaScript 主脚本，四种运行模式共用同一份本地持久化数据。

## 安装

1. 在 Stash 中先备份当前配置。
2. 将 `china-mobile-stash.stoverride` 导入为覆写文件。
3. 将 `scripts/china-mobile-hark-stash.js` 放入 Stash 主配置文件所在目录下的 `scripts` 子目录。最终路径应为 `./scripts/china-mobile-hark-stash.js`。若你的配置目录中已有 `scripts` 文件夹，只需把 JS 放进去，不要覆盖其他脚本。
4. 打开覆写文件，找到 `tiles` 下的 `argument`，把 `phone` 的空字符串改成自己的 11 位中国移动手机号，例如：

   `argument: '{"phone":"13800138000","showUsedFlow":false,"title":"中国移动"}'`

   号码只在本地 Stash 配置和 Stash 持久化存储中使用；不要把改好号码的配置公开分享。
5. 在 Stash 中启用 MitM，生成或选择 Stash CA 证书并安装到 iOS；然后到「设置 → 通用 → 关于本机 → 证书信任设置」中开启该证书的完全信任。
6. 确认 MitM 域名列表包含：`client.app.coc.10086.cn` 与 `10086.online-cmcc.cn`。
7. 连接 Stash 后，打开中国移动 App，使用短信验证码登录一次。登录请求捕获成功后，Stash 通知会提示已保存参数。
8. 返回 Stash 首页，查看「中国移动」Tile。首次请求可能需要几秒钟。

## 可调参数

捕获脚本的 `argument` 中，`capture:true` 表示启用登录捕获；将其改为 `false` 可暂停捕获。`notifyEachCapture:false` 表示只有首次捕获或登录恢复时通知，避免每次请求都弹通知。

Tile 的 `argument` 支持：

- `phone`：11 位移动手机号，必填。
- `showUsedFlow`：`false` 显示剩余流量；`true` 显示已用通用流量（与原版的显示切换语义一致）。
- `title`：Tile 标题。

如更换手机号，更新 Tile 的 `argument.phone` 并重新运行 Tile。

## 迁移内容

- 保留原版 AES-128-CBC / MD5 的请求加解密算法与请求签名规则。
- 保留按 `x-qen` 2/12/14 解密登录参数的捕获逻辑。
- 保留 autoLogin / refreshSession 请求头、加密参数、Cookie 捕获。
- 保留 Set-Cookie 响应捕获和 JSESSIONID 滚动更新。
- 保留话费、套餐流量、其他流量、语音查询 API，以及原有字段兼容和递归兜底解析。
- 保留登录态失效后的自动续期尝试（最多三种签名/正文变体，5 分钟内最多一次）。
- 保留 8 小时主动续期判断，以及每 20 分钟后台查询/保活。
- 保留今日已用流量、本地近 7 天历史、日均可用流量、月底剩余天数、流量用完预测、低余额提醒。
- 将 Egern 的自由布局 Widget DSL 改为 Stash 原生 Tile 文本面板。

## 有意调整

- 移除了原始版本向外部 ntfy 诊断服务发送诊断信息的逻辑；此迁移版不主动上报手机号摘要、Cookie 长度、登录参数字段或错误状态。
- Stash Tile 只支持标题、文字内容、图标、背景色和跳转 URL，不能复刻 Egern 的三层 SVG 圆环、液态玻璃透明卡片和桌面/锁屏小组件版式。
- 本地历史数据按日采样。若 Stash 长时间未运行，历史图会出现缺测，而不是凭空补值。

## 重要限制 / 排错

- MITM 必须已启用，且 Stash CA 证书必须在 iOS 中设为完全信任，否则无法捕获 HTTPS 登录请求。
- 如果中国移动 App 使用证书锁定（certificate pinning）或其登录接口改版，MITM 捕获可能失败；这不是 Tile 文本渲染的问题。
- Cron 依赖 Stash Network Extension（VPN）处于连接状态；VPN 未连接时无法保证 20 分钟任务执行。
- 自动续期是对原版逻辑的移植尝试，服务端风控、登录接口变化或验证码策略可能导致续期失败；失败时会回退到本地缓存，并在连续失败后提示重新登录。
- 此迁移版尚未在你的设备、你的中国移动账号和当前运营商服务端环境中完成端到端实测。已完成本地 Node.js 语法检查、YAML 解析检查、AES/MD5 对照测试、模拟登录参数捕获和模拟接口数据解析；静态及模拟测试通过不等于真实运营商接口已在你的设备上验证。

## 数据隐私

登录参数、Cookie、手机号及统计历史均存入 Stash 的本地持久化存储。请勿导出或公开分享 Stash 脚本运行时存储。该脚本不会把这些数据发送到第三方诊断服务。
