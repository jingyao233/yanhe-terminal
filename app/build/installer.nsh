!macro customHeader
  ManifestDPIAware true
  !define MUI_WELCOMEPAGE_TITLE "延河终端 // 课程视频与学习工作台"
  !define MUI_WELCOMEPAGE_TEXT "本向导将为您安装【延河终端】，集成了视频流提取、PPT 智能去重、离线/云端语音转写与 AI 结构化笔记生成。$\r$\n$\r$\n点击“下一步”选择安装目录并开始安装。"
  !define MUI_FINISHPAGE_TITLE "延河终端 安装完成"
  !define MUI_FINISHPAGE_TEXT "已成功部署延河终端桌面端与本地引擎。$\r$\n$\r$\n提示：您的课程库、笔记与加密凭证默认保存在独立数据目录中，卸载或升级均不会丢失。"
  !define MUI_UNWELCOMEPAGE_TITLE "卸载 延河终端"
  !define MUI_UNWELCOMEPAGE_TEXT "即将从您的计算机移除【延河终端】程序文件。$\r$\n$\r$\n您的课程档案、笔记与本地配置将予以保留，可随时重新安装恢复。"
!macroend

!macro customInit
  nsExec::ExecToStack 'taskkill /F /IM yanhe-engine.exe'
  Pop $0
  Pop $1
!macroend

!macro customUnInit
  nsExec::ExecToStack 'taskkill /F /IM yanhe-engine.exe'
  Pop $0
  Pop $1
!macroend

!macro customInstall
  Delete "$DESKTOP\延河课堂学习工作台.lnk"
  Delete "$SMPROGRAMS\延河课堂学习工作台.lnk"
!macroend
