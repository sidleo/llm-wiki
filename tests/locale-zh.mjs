// 现有测试以中文输出为基线；需要英文的用例自己覆盖 WIKI_LANG / setLocale。
// 这里必须强制固定为 zh，不能只做 ??=：外部 shell / CI 若带 WIKI_LANG=en，
// 会覆盖中文基线导致整套中文断言假红；英文用例在各自测试内显式设置 en。
process.env.WIKI_LANG = 'zh'
