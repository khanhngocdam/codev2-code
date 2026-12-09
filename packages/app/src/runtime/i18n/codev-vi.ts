// Fork-only: Vietnamese for app keys upstream's vi.ts does not translate yet (upstream ships new copy in English and
// translates it after language review). language.tsx merges these under vi.ts, so upstream's own translation wins as
// soon as it lands, and a key upstream drops from en.ts can be dropped here. Terms follow vi.ts: "Nhà cung cấp",
// "mô hình", "phiên", "dự án", "checkout".
export const dict = {
  "dialog.directory.breadcrumbs": "Đường dẫn thư mục",
  "dialog.directory.moreProjects": "Các dự án khác",
  "project.browse.back": "Quay lại danh sách dự án",
  "project.browse.history": "Xem lịch sử phiên…",
  "project.browse.newSession": "Phiên mới tại đây",
  "project.browse.partial": "Không thể tải một số phiên",
  "project.browse.title": "Duyệt dự án",
  "project.start.reconnect": "Kết nối lại",
  "session.new.project.other.search": "Tìm kiếm dự án khác",
  "session.new.workspace.useMainCheckout": "Dùng checkout chính",
  "settings.helpFeedback": "Trợ giúp & phản hồi",
  "settings.providers.account.remove.description": "{{provider}} sẽ không dùng tài khoản này nữa.",
  "settings.providers.account.remove.finalDescription":
    "Đây là tài khoản {{provider}} duy nhất của bạn, nên {{provider}} sẽ bị ngắt kết nối.",
  "settings.providers.account.remove.title": "Xóa {{account}}?",
  "settings.providers.disconnect.consoleDescription.one":
    "Thông tin đăng nhập của bạn sẽ bị xóa và {{count}} nhà cung cấp từ {{workspace}} sẽ không còn khả dụng.",
  "settings.providers.disconnect.consoleDescription.other":
    "Thông tin đăng nhập của bạn sẽ bị xóa và {{count}} nhà cung cấp từ {{workspace}} sẽ không còn khả dụng.",
  "settings.providers.disconnect.description":
    "Thông tin xác thực đã lưu sẽ bị xóa và các mô hình của nó sẽ không còn khả dụng.",
  "settings.providers.disconnect.title": "Ngắt kết nối {{provider}}?",
}
