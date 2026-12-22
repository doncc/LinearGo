<a id="top"></a>

# LinearGo

[![Release](https://img.shields.io/badge/release-v1.0.1-blue)](https://github.com/doncc/LinearGo/releases/latest)

🇨🇳 [简体中文](#lang-zh) | 🇺🇸 [English](#lang-en) | 🇯🇵 [日本語](#lang-ja) | 🇰🇷 [한국어](#lang-ko) | 🇸🇦 [العربية](#lang-ar)

---

<a id="lang-zh"></a>

## 🇨🇳 简体中文

🇨🇳 **简体中文** | 🇺🇸 [English](#lang-en) | 🇯🇵 [日本語](#lang-ja) | 🇰🇷 [한국어](#lang-ko) | 🇸🇦 [العربية](#lang-ar)

### 这是什么

LinearGo 是一套面向小团队自托管的项目协作与工单管理系统，复刻 Linear 的日常核心协作体验，帮助团队把工单、项目和文档留在自己的内网或私有服务器中，不再受免费版团队数量与工单上限限制，并支持团队成员把各自的 AI 助手直接接入同一套协作平台。

### 主要功能

- **团队与工单协作**：多团队管理、列表 / 看板 / 表格三种视图、筛选与自定义视图保存、批量改状态、活跃 / 归档 / 回收站切换、团队待分诊队列以及“我的工单”。
- **项目、迭代与知识文档**：项目与里程碑跟踪、迭代周期管理、工作区文档库，以及多套分类标签、模板和主页资源管理。
- **日常效率与体验**：收件箱通知、全局搜索、快捷新建工单、亮暗主题切换、移动端基础浏览适配；他人或 AI 助手修改内容后页面会自动同步刷新；左下角显示当前版本并在有新发布时静默提示（仅作文字提示，不引导下载）。
- **AI 助手协作接入（MCP）**：提供读写（135 项能力）与只读（43 项能力）两个独立入口，兼容 Linear 官方常用能力习惯，替换服务地址和个人密钥即可平滑接入。
- **管理与历史迁移**：首次启动初始化向导、成员与只读访客管理、个人密钥自助签发与随时吊销、Linear 历史数据迁移预检与幂等导入、内置中文手册检索、本地备份状态查看。
- **自动化与评审配置**：提供自动化规则、代码评审标准与风险评估、AI 技能库管理界面（当前为本地记录模式，详见下文边界说明）。

### 部署与升级

#### 环境准备

- 一台安装了 Docker 与 Docker Compose 的内网主机或服务器，默认使用 `3840` 端口（可自行修改）。
- 能正常拉取官方数据库基础镜像，或预先准备好对应镜像。

#### 从 Release 部署包快速启动

1. 前往 [Releases 页面](https://github.com/doncc/LinearGo/releases/latest)下载 `v1.0.1` 的全部附件并放到同一个目录：
   - `lineargo-app-v1.0.1.tar.gz`（应用镜像包）
   - `docker-compose.yml`（启动配置）
   - `default.env.example`（配置模板）
   - `backup.sh`（一键备份脚本）
   - `SHA256SUMS.txt`（可选，用于校验文件完整性）
2. 将 `default.env.example` 复制为 `.env`，**务必修改里面的数据库密码、会话密钥与令牌加密密钥**，不要沿用默认值。
3. 导入应用镜像并启动服务：

```bash
docker load -i lineargo-app-v1.0.1.tar.gz
docker compose up -d
```

4. 浏览器打开 `http://<服务器地址>:3840`，看到初始化向导即表示部署成功。

#### 常用配置项

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3840` | 网页与 AI 接入共用的访问端口 |
| `POSTGRES_PASSWORD` | 示例值 | 数据库密码，首次启动前必须更换 |
| `MAX_UPLOAD_MB` | `100` | 单个附件上传上限（MB） |
| `PUBLIC_BASE_URL` | 留空 | 对外访问地址；留空时按请求自动适配 |
| `COOKIE_SECRET` | 示例值 | 登录会话密钥，建议改为随机长字符串 |
| `TOKEN_ENC_KEY` | 示例值 | 个人密钥加密串，首次设定后请妥善保管、不要随意更换 |

#### 升级方式

下载新版本部署包中的 `lineargo-app-vX.X.X.tar.gz` 与新的 `docker-compose.yml`，保持原有 `.env` 和数据目录不变，重新导入镜像并执行重启命令即可完成平滑升级，历史数据与附件会自动保留。

### 首次使用与日常上手

1. **初始化工作区**：首次打开网页，按向导填写工作区名称、管理员账号和默认团队，并**立即保存仅显示一次的初始密钥**。
2. **添加成员**：管理员在后台添加团队成员或只读访客；成员登录后可协作非私有内容，访客仅具备只读权限。
3. **接入个人 AI 助手**：成员在“系统管理与 MCP → MCP 密钥与接入”中签发个人密钥（日常协作选读写，仅查询汇总选只读），把服务地址与个人密钥填入常见 AI 助手配置后，问一句“我是谁、能看到哪些团队”即可确认接通；密钥不用或怀疑泄露时可随时吊销重签。
4. **迁移历史数据**：管理员在“系统管理与 MCP → 数据迁移”上传导出包，先点击“预检预览”确认数量，再执行导入；重复导入不会生成重复工单，原数据中的外链附件地址会汇总列出便于核对。

### 数据备份

在部署目录运行自带的 `backup.sh`，会同时导出业务数据与上传附件到 `backups/` 目录，默认保留最近 **14 份**。建议配合服务器定时任务定期执行，并定期拷贝一份到其他机器保存。

### 使用边界与暂未开放的能力

- **外部联动为本地记录模式**：项目通知群频道、代码评审与仓库清单、自动化规则运行目前均在本地记录，未直连外部聊天软件、代码托管平台或大模型服务；缺失功能反馈写入后台本地列表。
- **内网定位与账号边界**：当前面向局域网或内网自托管，暂不支持自助改密（需联系管理员重置）、邮件找回密码与第三方单点登录；如需暴露到公网，请自行配备反向代理与加密访问。
- **暂未开放的能力**：共 15 个功能域暂未开放（12 个未开放、3 个部分缺失），包括战略倡议管理、客户档案与需求、发布流水线与灰度开关、AI 用量账单、嵌入式小组件等，后续按需逐步迭代。
- **新版检测说明**：左下角的新版提示会在仓库公开并发布高于当前版本的新 Release 后自动生效；断网、离线或私有状态下不会报错。

### 常见问题

- **同局域网打不开网页**：检查本机是否开启全局代理拦截了内网网段，以及服务器防火墙是否放行 `3840` 端口。
- **AI 助手提示无权限或看不到工具**：确认密钥填写完整、未误选只读密钥去执行写操作、密钥未被吊销，并重启或重新加载 AI 客户端。
- **忘记保存刚签发的密钥**：完整密钥只展示一次，在后台直接吊销旧密钥并重新签发一把即可。
- **忘记登录密码**：当前版本暂不支持自助找回，请联系工作区管理员在后台重置。
- **怎么确认服务是否正常运行**：浏览器或请求 `http://<服务器地址>:3840/api/health`，返回正常状态即说明服务在线。

### 更多文档

- [使用手册与 MCP 接入指南](doc/使用手册与MCP接入指南.md)
- [新人上手与 AI 接入 MCP 指南](doc/新人上手与AI接入MCP指南.md)

[↑ 返回顶部](#top)

---

<a id="lang-en"></a>

## 🇺🇸 English

🇨🇳 [简体中文](#lang-zh) | 🇺🇸 **English** | 🇯🇵 [日本語](#lang-ja) | 🇰🇷 [한국어](#lang-ko) | 🇸🇦 [العربية](#lang-ar)

### What is LinearGo

LinearGo is a self-hosted project collaboration and issue tracking system designed for small teams. It mirrors the everyday workflows of Linear so your team can keep issues, projects, and documents on your own private server or LAN—without free-tier team or issue caps—while allowing every member to connect their own AI assistant to the same workspace.

### Key Features

- **Teams & Issue Tracking**: Multiple teams, list / board / table views, filters and saved custom views, bulk status updates, active / archived / trash toggles, team triage queue, and “My Issues”.
- **Projects, Cycles & Docs**: Project and milestone tracking, iteration cycles, workspace document library, multiple label sets, templates, and home resources.
- **Everyday Productivity & UX**: Inbox notifications, global search, quick issue creation, light/dark themes, basic mobile browsing layout, automatic live refresh after edits by teammates or AI assistants, and a sidebar version display with silent new-release notices (text hint only, no download link).
- **AI Assistant Access (MCP)**: Separate read-write (135 tools) and read-only (43 tools) endpoints matching standard Linear tool habits—swap the endpoint URL and personal key to connect smoothly.
- **Admin & Data Migration**: First-run setup wizard, member and read-only guest management, self-service personal key issuance and revocation, historical Linear data import with preview and deduplication, built-in manual search, and local backup status view.
- **Automations & Review Settings**: Configuration views for automation rules, code review criteria, risk assessments, and AI skills (stored locally—see boundaries below).

### Deployment & Upgrade

#### Prerequisites

- A LAN host or private server with Docker and Docker Compose installed. Port `3840` is used by default (configurable).
- Ability to pull the official database base image, or having it preloaded locally.

#### Quick Start from Release Assets

1. Download all `v1.0.1` assets from the [Releases page](https://github.com/doncc/LinearGo/releases/latest) into one folder:
   - `lineargo-app-v1.0.1.tar.gz` (application image archive)
   - `docker-compose.yml` (startup configuration)
   - `default.env.example` (configuration template)
   - `backup.sh` (backup script)
   - `SHA256SUMS.txt` (optional integrity checksums)
2. Copy `default.env.example` to `.env` and **replace the default database password, session secret, and token encryption key**.
3. Load the image and start the services:

```bash
docker load -i lineargo-app-v1.0.1.tar.gz
docker compose up -d
```

4. Open `http://<server-address>:3840` in your browser. Seeing the setup wizard confirms the service is running.

#### Common Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3840` | Shared port for web UI and AI assistant access |
| `POSTGRES_PASSWORD` | Sample value | Database password; must be changed before first start |
| `MAX_UPLOAD_MB` | `100` | Maximum single attachment size (MB) |
| `PUBLIC_BASE_URL` | Empty | External base URL; auto-detected if left empty |
| `COOKIE_SECRET` | Sample value | Session secret; change to a random long string |
| `TOKEN_ENC_KEY` | Sample value | Encryption key for stored personal keys; keep safe and do not rotate casually |

#### Upgrading

Download the newer `lineargo-app-vX.X.X.tar.gz` and `docker-compose.yml`, keep your existing `.env` and data volumes intact, load the new image, and restart the stack. Existing data and uploads are preserved.

### First-Time Setup & Daily Use

1. **Initialize Workspace**: Complete the setup wizard (workspace name, admin account, default team) and **save the one-time initial key immediately**.
2. **Add Members**: Add teammates or read-only guests in admin settings. Members collaborate on non-private items; guests are read-only.
3. **Connect Your AI Assistant**: Issue a personal key under “Admin & MCP” (read-write for daily work, read-only for querying). Configure your AI client with the server URL and key, then ask “Who am I and which teams can I see?” to verify. Revoke and reissue anytime if needed.
4. **Migrate Historical Data**: Upload an export bundle under “Admin & MCP → Data Migration”, preview counts first, then run import. Re-running does not create duplicate issues, and external attachment URLs are listed for follow-up.

### Data Backup

Run `backup.sh` inside the deployment folder to export both business data and uploaded files into `backups/`. By default the latest **14 backups** are retained. Schedule it regularly and copy backups off-host periodically.

### Current Boundaries & Deferred Features

- **Local Adapter Mode**: Project chat channels, code reviews/repositories, automation run logs, and missing-feature feedback are recorded locally without connecting to external chat apps, Git platforms, or LLM gateways.
- **LAN-First Accounts**: Built for private/LAN self-hosting. Self-service password changes, email password resets, and external SSO are not included yet. Use a reverse proxy with HTTPS if exposing over the public internet.
- **Deferred Areas**: 15 feature areas are not enabled yet (12 unopened, 3 partial), including initiatives, customers & requests, releases & feature flags, AI usage billing, and embedded widgets.
- **Update Notice Behavior**: The sidebar new-version hint activates once the repository is public and a newer Release is published. Offline or private environments stay silent with no error message.

### FAQ

- **Cannot open the site on LAN**: Check whether a local proxy is intercepting LAN addresses and ensure port `3840` is allowed through the firewall.
- **AI assistant gets denied or shows no tools**: Verify the key format, make sure you are not using a read-only key for write actions, confirm it has not been revoked, and reload/restart the client.
- **Lost a newly issued key**: Full keys are shown only once. Revoke the old key and issue a new one.
- **Forgot login password**: Ask a workspace administrator to reset it in the admin panel.
- **How to check service health**: Visit `http://<server-address>:3840/api/health` and confirm it reports healthy status.

### More Documentation

*(Currently available in Chinese)*

- [User Manual & MCP Guide](doc/使用手册与MCP接入指南.md)
- [Onboarding & AI MCP Setup Guide](doc/新人上手与AI接入MCP指南.md)

[↑ Back to top](#top)

---

<a id="lang-ja"></a>

## 🇯🇵 日本語

🇨🇳 [简体中文](#lang-zh) | 🇺🇸 [English](#lang-en) | 🇯🇵 **日本語** | 🇰🇷 [한국어](#lang-ko) | 🇸🇦 [العربية](#lang-ar)

### LinearGo とは

LinearGo は小規模チーム向けのセルフホスト型プロジェクト管理・課題追跡システムです。Linear の日常的な操作体験を再現し、無料プランのチーム数・課題数の上限を気にせず社内ネットワークや自社サーバー上で課題・プロジェクト・ドキュメントを管理できます。メンバー各自の AI アシスタントを同じワークスペースに接続できます。

### 主な機能

- **チームと課題管理**: 複数チーム対応、リスト / ボード / テーブルの 3 ビュー切替、フィルタとカスタムビュー保存、ステータス一括変更、アクティブ / アーカイブ / ゴミ箱切替、トリアージキュー、「自分の課題」。
- **プロジェクト・サイクル・ドキュメント**: プロジェクトとマイルストーン管理、イテレーションサイクル、ワークスペースドキュメント、複数ラベルセット、テンプレート、ホームリソース管理。
- **日々の効率と使いやすさ**: 受信トレイ通知、グローバル検索、クイック課題作成、ライト / ダークテーマ、モバイルの基本表示対応、他メンバーや AI による変更の自動反映、サイドバー下部のバージョン表示と新版リリース通知（文字表示のみ・ダウンロード誘導なし）。
- **AI アシスタント連携（MCP）**: 読み書き（135 機能）と読み取り専用（43 機能）の 2 系統を提供し、Linear 公式と同じ使い勝手で接続先と個人キーを差し替えるだけで利用できます。
- **管理とデータ移行**: 初回セットアップウィザード、メンバー・閲覧専用ゲスト管理、個人キーの発行と失効、Linear 履歴データの事前プレビューと重複防止付きインポート、内蔵マニュアル検索、バックアップ状況確認。
- **自動化とレビュー設定**: 自動化ルール、コードレビュー基準・リスク評価、AI スキル管理画面を用意しています（現在はローカル記録モードです）。

### デプロイとアップデート

#### 事前準備

- Docker と Docker Compose が利用可能な社内サーバーまたはホスト（既定ポートは `3840`、変更可能）。
- 公式データベースベースイメージを取得できる環境。

#### Release パッケージからの起動手順

1. [Releases ページ](https://github.com/doncc/LinearGo/releases/latest) から `v1.0.1` のファイルをすべてダウンロードし、同じフォルダに置きます:
   - `lineargo-app-v1.0.1.tar.gz`（アプリイメージ）
   - `docker-compose.yml`（起動設定）
   - `default.env.example`（設定テンプレート）
   - `backup.sh`（バックアップスクリプト）
   - `SHA256SUMS.txt`（任意: 整合性確認用）
2. `default.env.example` を `.env` にコピーし、**データベースパスワード、セッション鍵、トークン暗号化鍵を必ず変更**してください。
3. イメージを読み込んで起動します:

```bash
docker load -i lineargo-app-v1.0.1.tar.gz
docker compose up -d
```

4. ブラウザで `http://<サーバーアドレス>:3840` を開き、初回セットアップ画面が表示されれば完了です。

#### 主な設定項目

| 項目 | 既定値 | 説明 |
| :--- | :--- | :--- |
| `PORT` | `3840` | Web 画面と AI 連携の共用ポート |
| `POSTGRES_PASSWORD` | サンプル値 | データベースパスワード（初回起動前に変更必須） |
| `MAX_UPLOAD_MB` | `100` | 添付ファイル 1 件あたりの上限（MB） |
| `PUBLIC_BASE_URL` | 空欄 | 外部アクセス用 URL（空欄時は自動判別） |
| `COOKIE_SECRET` | サンプル値 | ログインセッション用の秘密文字列 |
| `TOKEN_ENC_KEY` | サンプル値 | 個人キー保管用の暗号鍵（設定後は紛失・安易な変更を避けてください） |

#### アップデート方法

新バージョンの `lineargo-app-vX.X.X.tar.gz` と `docker-compose.yml` を取得し、既存の `.env` とデータ領域を保ったままイメージを再読込して再起動すると、既存データと添付ファイルを保持したまま更新できます。

### 初回セットアップと日常利用

1. **ワークスペース初期化**: 画面の案内に従いワークスペース名・管理者・既定チームを作成し、**一度だけ表示される初期キーをすぐ保存**します。
2. **メンバー追加**: 管理画面からメンバーまたは閲覧専用ゲストを追加します。
3. **AI アシスタント接続**: 「システム管理と MCP」で個人キーを発行し（通常利用は読み書き、参照のみは読み取り専用）、AI クライアントへ設定後に「私は誰で、どのチームが見えますか」と確認します。不要になったキーはいつでも失効できます。
4. **履歴データ移行**: 管理画面のデータ移行からエクスポートファイルをアップロードし、プレビュー確認後にインポートします。再実行しても課題は重複しません。

### バックアップ

デプロイフォルダ内の `backup.sh` を実行すると、業務データと添付ファイルを `backups/` にまとめて保存します（既定で直近 **14 世代**を保持）。定期実行と別マシンへの保管をおすすめします。

### 現在の制約と未開放機能

- **外部連携はローカル記録モード**: 通知チャンネル作成、コードレビュー・リポジトリ管理、自動化実行ログ、機能要望フィードバックはローカルにのみ保存され、外部サービスや LLM には接続しません。
- **社内ネットワーク前提**: パスワードのセルフ変更、メールによる再設定、外部 SSO は未対応です。インターネット公開する場合はリバースプロキシと HTTPS を別途用意してください。
- **未開放の領域**: 15 領域（未開放 12・一部未対応 3）は今後の拡張予定です（イニシアチブ、顧客・要望、リリース・機能フラグ、AI 使用量課金、埋め込みウィジェット等）。
- **新版通知の挙動**: リポジトリが公開され、より新しい Release が発行されるとサイドバー下部に文字で通知されます。オフラインや非公開時はエラーを表示しません。

### よくある質問

- **LAN から画面が開けない**: プロキシが社内アドレスを中継していないか、ファイアウォールで `3840` 番ポートが許可されているか確認してください。
- **AI が権限エラーになる・ツールが出ない**: キーの形式、読み取り専用キーで書き込みしていないか、失効済みでないかを確認し、クライアントを再読み込みしてください。
- **発行したキーを控え忘れた**: フルキーは一度しか表示されません。古いキーを失効させ、新規発行してください。
- **パスワードを忘れた**: 管理画面からワークスペース管理者にリセットしてもらってください。
- **稼働確認方法**: `http://<サーバーアドレス>:3840/api/health` にアクセスし、正常応答を確認します。

### 関連ドキュメント

*（現時点では中国語のみ）*

- [利用マニュアルと MCP 接続ガイド](doc/使用手册与MCP接入指南.md)
- [新規メンバー向け AI MCP 接続ガイド](doc/新人上手与AI接入MCP指南.md)

[↑ トップへ戻る](#top)

---

<a id="lang-ko"></a>

## 🇰🇷 한국어

🇨🇳 [简体中文](#lang-zh) | 🇺🇸 [English](#lang-en) | 🇯🇵 [日本語](#lang-ja) | 🇰🇷 **한국어** | 🇸🇦 [العربية](#lang-ar)

### LinearGo 소개

LinearGo는 소규모 팀을 위한 자체 호스팅 프로젝트 협업 및 이슈 관리 시스템입니다. Linear의 일상적인 협업 흐름을 재현하여 무료 플랜의 팀 수·이슈 수 제한 없이 사내망이나 개인 서버에서 이슈, 프로젝트, 문서를 관리하고, 각 팀원의 AI 어시스턴트를 동일한 워크스페이스에 연결할 수 있습니다.

### 주요 기능

- **팀 및 이슈 협업**: 다중 팀 관리, 목록 / 보드 / 테이블 3가지 보기, 필터 및 사용자 지정 보기 저장, 상태 일괄 변경, 활성 / 보관 / 휴지통 전환, 트리아지 대기열, “내 이슈”.
- **프로젝트, 사이클 및 문서**: 프로젝트와 마일스톤 추적, 반복 사이클 관리, 워크스페이스 문서함, 다중 라벨 세트, 템플릿 및 홈 리소스 관리.
- **일상 생산성 및 사용성**: 받은편지함 알림, 전역 검색, 빠른 이슈 생성, 라이트/다크 테마, 모바일 기본 화면 대응, 동료나 AI 수정 시 자동 새로고침, 왼쪽 하단 버전 표시 및 조용한 새 버전 알림(텍스트 표시만 제공, 다운로드 유도 없음).
- **AI 어시스턴트 연동(MCP)**: 읽기/쓰기(135개 기능)와 읽기 전용(43개 기능) 엔드포인트를 분리 제공하며, 기존 Linear 사용 습관 그대로 주소와 개인 키만 바꿔 연결할 수 있습니다.
- **관리 및 데이터 마이그레이션**: 최초 실행 마법사, 멤버 및 읽기 전용 게스트 관리, 개인 키 자체 발급/폐기, Linear 이전 데이터 사전 미리보기 및 중복 방지 가져오기, 내장 매뉴얼 검색, 로컬 백업 상태 확인.
- **자동화 및 리뷰 설정**: 자동화 규칙, 코드 리뷰 기준·위험 평가, AI 스킬 관리 화면 제공(현재 로컬 기록 모드, 아래 제약 참고).

### 배포 및 업그레이드

#### 사전 준비

- Docker와 Docker Compose가 설치된 사내 호스트 또는 서버(기본 포트 `3840`, 변경 가능).
- 공식 데이터베이스 기본 이미지를 내려받을 수 있는 환경.

#### Release 패키지로 빠른 시작

1. [Releases 페이지](https://github.com/doncc/LinearGo/releases/latest)에서 `v1.0.1` 파일 전체를 받아 한 폴더에 둡니다:
   - `lineargo-app-v1.0.1.tar.gz` (애플리케이션 이미지 패키지)
   - `docker-compose.yml` (실행 설정)
   - `default.env.example` (설정 템플릿)
   - `backup.sh` (백업 스크립트)
   - `SHA256SUMS.txt` (선택: 무결성 검증용)
2. `default.env.example`을 `.env`로 복사한 뒤 **데이터베이스 비밀번호, 세션 키, 토큰 암호화 키를 반드시 변경**합니다.
3. 이미지를 불러온 후 서비스를 시작합니다:

```bash
docker load -i lineargo-app-v1.0.1.tar.gz
docker compose up -d
```

4. 브라우저에서 `http://<서버주소>:3840`에 접속해 초기 설정 마법사가 보이면 성공입니다.

#### 주요 설정 항목

| 항목 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `PORT` | `3840` | 웹과 AI 연동 공용 포트 |
| `POSTGRES_PASSWORD` | 예시 값 | 데이터베이스 비밀번호(최초 실행 전 변경 필수) |
| `MAX_UPLOAD_MB` | `100` | 파일 1개당 최대 업로드 용량(MB) |
| `PUBLIC_BASE_URL` | 비움 | 외부 접속 주소(비우면 요청 기준으로 자동 처리) |
| `COOKIE_SECRET` | 예시 값 | 로그인 세션용 임의 비밀 문자열 |
| `TOKEN_ENC_KEY` | 예시 값 | 개인 키 암호화 키(설정 후 안전히 보관하고 임의 변경 금지) |

#### 업그레이드 방법

새 버전의 `lineargo-app-vX.X.X.tar.gz`와 `docker-compose.yml`을 내려받아 기존 `.env`와 데이터 볼륨을 유지한 채 이미지를 다시 로드하고 재시작하면 기존 데이터와 첨부파일이 그대로 보존됩니다.

### 초기 설정 및 일상 사용

1. **워크스페이스 초기화**: 마법사에 따라 워크스페이스 이름, 관리자, 기본 팀을 만들고 **한 번만 표시되는 초기 키를 즉시 저장**합니다.
2. **멤버 추가**: 관리자 화면에서 멤버 또는 읽기 전용 게스트를 추가합니다.
3. **AI 어시스턴트 연결**: “시스템 관리 및 MCP”에서 개인 키를 발급(일상 협업은 읽기/쓰기, 조회 전용은 읽기 전용)하고 AI 클라이언트에 입력한 뒤 “나는 누구이고 어떤 팀이 보이나요?”라고 물어 확인합니다. 필요 없으면 언제든 폐기할 수 있습니다.
4. **이전 데이터 가져오기**: 데이터 마이그레이션에서 내보내기 파일을 올려 미리보기로 수량을 확인한 뒤 가져옵니다. 반복 실행해도 중복 이슈가 생기지 않습니다.

### 데이터 백업

배포 폴더에서 `backup.sh`를 실행하면 업무 데이터와 첨부파일을 `backups/` 폴더에 저장합니다(기본 최근 **14개** 보관). 정기 작업으로 등록하고 별도 저장소에도 주기적으로 복사해 두세요.

### 현재 제약 및 미개방 기능

- **외부 연동 로컬 기록 모드**: 알림 채널 생성, 코드 리뷰/저장소 목록, 자동화 실행 로그, 누락 기능 피드백은 로컬에만 기록되며 외부 서비스나 LLM에 연결되지 않습니다.
- **사내망 중심 계정 정책**: 비밀번호 직접 변경, 이메일 재설정, 외부 SSO는 아직 지원하지 않습니다. 외부 공개 시에는 리버스 프록시와 HTTPS를 별도로 구성해야 합니다.
- **미개방 영역**: 15개 영역(미개방 12개, 일부 미구현 3개)은 추후 확장 예정입니다(이니셔티브, 고객 및 요청, 릴리스/기능 플래그, AI 사용량 과금, 임베드 위젯 등).
- **새 버전 알림 동작**: 저장소가 공개되고 더 높은 버전의 Release가 게시되면 왼쪽 하단에 텍스트로 표시됩니다. 오프라인이거나 비공개 상태에서는 오류를 띄우지 않습니다.

### 자주 묻는 질문

- **사내망에서 접속이 안 될 때**: 프록시가 사내 대역을 가로채는지, 방화벽에서 `3840` 포트가 열려 있는지 확인하세요.
- **AI에서 권한 오류가 나거나 도구가 안 보일 때**: 키 형식, 읽기 전용 키로 쓰기를 시도하는지, 폐기 여부를 확인하고 클라이언트를 다시 시작하세요.
- **발급한 키를 잊었을 때**: 전체 키는 한 번만 표시됩니다. 기존 키를 폐기하고 새로 발급하세요.
- **로그인 비밀번호를 잊었을 때**: 관리자에게 관리자 화면에서 재설정을 요청하세요.
- **서비스 상태 확인**: `http://<서버주소>:3840/api/health`에 접속해 정상 응답을 확인합니다.

### 추가 문서

*(현재 중국어로 제공됩니다)*

- [사용 매뉴얼 및 MCP 연결 가이드](doc/使用手册与MCP接入指南.md)
- [신규 멤버용 AI MCP 설정 가이드](doc/新人上手与AI接入MCP指南.md)

[↑ 맨 위로](#top)

---

<a id="lang-ar"></a>

<div dir="rtl">

## 🇸🇦 العربية

🇨🇳 [简体中文](#lang-zh) | 🇺🇸 [English](#lang-en) | 🇯🇵 [日本語](#lang-ja) | 🇰🇷 [한국어](#lang-ko) | 🇸🇦 **العربية**

### ما هو LinearGo

LinearGo هو نظام إدارة مشاريع وتتبع مهام ذاتي الاستضافة مصمم للفرق الصغيرة. يحاكي تجربة العمل اليومية في Linear حتى يتمكن فريقك من حفظ المهام والمشاريع والمستندات داخل شبكتك المحلية أو خادمك الخاص دون حدود الخطة المجانية لعدد الفرق أو المهام، مع إمكانية ربط المساعد الذكي الخاص بكل عضو بنفس مساحة العمل.

### الميزات الرئيسية

- **الفرق وإدارة المهام**: دعم عدة فرق، وثلاث طرق عرض (قائمة / لوحة / جدول)، وفلاتر وطرق عرض مخصصة محفوظة، وتغيير الحالة جماعيًا، والتبديل بين النشط والمؤرشف وسلة المهملات، وقائمة الفرز، وقسم «مهامي».
- **المشاريع والدورات والمستندات**: تتبع المشاريع والمعالم، وإدارة دورات التكرار، ومكتبة مستندات لمساحة العمل، ومجموعات متعددة من التصنيفات والقوالب وموارد الصفحة الرئيسية.
- **الإنتاجية وتجربة الاستخدام**: إشعارات البريد الوارد، وبحث شامل، وإنشاء سريع للمهام، ووضع فاتح/داكن، وتوافق أساسي مع شاشات الجوال، وتحديث تلقائي عند تعديل الزملاء أو المساعد الذكي، وعرض رقم الإصدار أسفل الشريط الجانبي مع تنبيه نصي صامت عند توفر إصدار جديد (دون رابط تحميل).
- **ربط المساعد الذكي (MCP)**: مدخلان منفصلان للقراءة والكتابة (135 أداة) وللقراءة فقط (43 أداة)، متوافقان مع أسلوب استخدام Linear المعتاد بمجرد استبدال العنوان والمفتاح الشخصي.
- **الإدارة ونقل البيانات**: معالج إعداد أولي، وإدارة الأعضاء والضيوف للقراءة فقط، وإصدار المفاتيح الشخصية وإلغاؤها ذاتيًا، ومعاينة استيراد بيانات Linear السابقة مع منع التكرار، وبحث داخل الأدلة المضمنة، وعرض حالة النسخ الاحتياطي المحلي.
- **الأتمتة وإعدادات المراجعة**: واجهات لقواعد الأتمتة ومعايير مراجعة الكود وتقييم المخاطر ومهارات الذكاء الاصطناعي (تعمل حاليًا بوضع التسجيل المحلي).

### النشر والترقية

#### المتطلبات

- خادم محلي أو خاص مثبت عليه Docker وDocker Compose. المنفذ الافتراضي هو `3840` (قابل للتغيير).
- القدرة على سحب صورة قاعدة البيانات الرسمية الأساسية.

#### البدء السريع من حزمة الإصدار (Release)

1. نزّل جميع ملفات الإصدار `v1.0.1` من [صفحة الإصدارات](https://github.com/doncc/LinearGo/releases/latest) وضعها في مجلد واحد:
   - `lineargo-app-v1.0.1.tar.gz` (أرشيف صورة التطبيق)
   - `docker-compose.yml` (إعداد التشغيل)
   - `default.env.example` (قالب الإعدادات)
   - `backup.sh` (سكربت النسخ الاحتياطي)
   - `SHA256SUMS.txt` (اختياري للتحقق من سلامة الملفات)
2. انسخ `default.env.example` إلى `.env` و**احرص على تغيير كلمة مرور قاعدة البيانات ومفتاح الجلسة ومفتاح تشفير الرموز**.
3. حمّل الصورة وشغّل الخدمة:

```bash
docker load -i lineargo-app-v1.0.1.tar.gz
docker compose up -d
```

4. افتح المتصفح على `http://<عنوان-الخادم>:3840`؛ ظهور معالج الإعداد يعني نجاح التشغيل.

#### الإعدادات الشائعة

| الإعداد | القيمة الافتراضية | الوصف |
| :--- | :--- | :--- |
| `PORT` | `3840` | المنفذ المشترك للواجهة وربط المساعد الذكي |
| `POSTGRES_PASSWORD` | قيمة تجريبية | كلمة مرور قاعدة البيانات (يجب تغييرها قبل أول تشغيل) |
| `MAX_UPLOAD_MB` | `100` | الحد الأقصى لحجم المرفق الواحد (ميجابايت) |
| `PUBLIC_BASE_URL` | فارغ | العنوان الخارجي؛ يُكتشف تلقائيًا عند تركه فارغًا |
| `COOKIE_SECRET` | قيمة تجريبية | سلسلة سرية لجلسات الدخول |
| `TOKEN_ENC_KEY` | قيمة تجريبية | مفتاح تشفير لحفظ المفاتيح الشخصية (احتفظ به ولا تغيّره عشوائيًا) |

#### طريقة الترقية

نزّل الملفين الجديدين `lineargo-app-vX.X.X.tar.gz` و`docker-compose.yml` مع الاحتفاظ بملف `.env` ومجلدات البيانات الحالية، ثم أعد تحميل الصورة وأعد تشغيل الخدمة ليتم الحفاظ على جميع البيانات والمرفقات.

### الإعداد الأولي والاستخدام اليومي

1. **تهيئة مساحة العمل**: أكمل معالج الإعداد (اسم المساحة، حساب المدير، الفريق الافتراضي) و**احفظ المفتاح الأولي فورًا لأنه يظهر مرة واحدة فقط**.
2. **إضافة الأعضاء**: أضف أعضاء الفريق أو ضيوفًا بصلاحية القراءة فقط من لوحة الإدارة.
3. **ربط المساعد الذكي**: أصدر مفتاحك الشخصي من «إدارة النظام وMCP» (قراءة/كتابة للعمل اليومي أو قراءة فقط للاستعلام)، وأدخله مع عنوان الخادم في عميل الذكاء الاصطناعي، ثم اختبره بسؤال: «من أنا وما هي الفرق التي أراها؟». يمكنك إلغاء المفتاح وإعادة إصداره في أي وقت.
4. **نقل البيانات السابقة**: ارفع ملف التصدير من قسم نقل البيانات، واضغط معاينة أولًا ثم نفّذ الاستيراد؛ إعادة الاستيراد لا تنشئ مهام مكررة.

### النسخ الاحتياطي

شغّل `backup.sh` داخل مجلد النشر لحفظ بيانات العمل والمرفقات داخل مجلد `backups/` (يحتفظ افتراضيًا بآخر **14 نسخة**). يُنصح بجدولته دوريًا وحفظ نسخة على جهاز آخر.

### القيود الحالية والميزات المؤجلة

- **وضع المحاكاة المحلي للخدمات الخارجية**: إنشاء قنوات الدردشة، ومراجعات الكود وقوائم المستودعات، وسجلات الأتمتة، وتقارير الميزات المفقودة تُحفظ محليًا دون اتصال بمنصات خارجية أو نماذج لغوية.
- **حسابات موجهة للشبكة الداخلية**: لا يدعم حاليًا تغيير كلمة المرور ذاتيًا أو استعادتها بالبريد أو تسجيل الدخول الموحد الخارجي. عند النشر على الإنترنت يُرجى استخدام وكيل عكسي مع تشفير HTTPS.
- **ميزات مؤجلة**: 15 مجالًا غير مفعّل حاليًا (12 غير متاح و3 متاح جزئيًا)، تشمل المبادرات الاستراتيجية، والعملاء والطلبات، وإصدارات النشر ومفاتيح الميزات، وفوترة استخدام الذكاء الاصطناعي، والأدوات المضمنة.
- **تنبيه الإصدار الجديد**: يعمل التنبيه النصي أسفل الشريط الجانبي بعد جعل المستودع عامًا ونشر إصدار أحدث؛ وفي حال عدم وجود اتصال أو بقاء المستودع خاصًا لا تظهر أي أخطاء.

### الأسئلة الشائعة

- **تعذر فتح الصفحة على الشبكة المحلية**: تحقق من أن البروكسي لا يعترض عناوين الشبكة الداخلية، وتأكد من فتح المنفذ `3840` في جدار الحماية.
- **ظهور خطأ صلاحية أو اختفاء الأدوات لدى المساعد الذكي**: تحقق من صيغة المفتاح، وعدم استخدام مفتاح للقراءة فقط في عمليات الكتابة، وعدم إلغائه، ثم أعد تشغيل العميل.
- **فقدان المفتاح بعد إصداره**: يظهر المفتاح الكامل مرة واحدة فقط؛ ألغِ القديم وأصدر مفتاحًا جديدًا.
- **نسيان كلمة المرور**: اطلب من مدير مساحة العمل إعادة تعيينها من لوحة الإدارة.
- **كيف أتحقق من عمل الخدمة**: افتح `http://<عنوان-الخادم>:3840/api/health` للتأكد من الاستجابة السليمة.

### وثائق إضافية

*(متوفرة حاليًا باللغة الصينية)*

- [دليل الاستخدام وربط MCP](doc/使用手册与MCP接入指南.md)
- [دليل البدء السريع للأعضاء الجدد وربط الذكاء الاصطناعي](doc/新人上手与AI接入MCP指南.md)

[↑ العودة إلى الأعلى](#top)

</div>
