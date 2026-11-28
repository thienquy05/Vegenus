// Fixed guest strings (T3.1b), [English, Vietnamese]: guest UI §6 common states, §7, §9 and theme system §2. The
// couple's own words come from the published wording (`copy` in guest_open), not from here.
export const COPY = {
  // G-E1 and the entry screens (screens G-E1, G-E3; guest UI §7 "No access"), shown before the page is known.
  // G-E1, G-E2 and the retry screen (T3.5, .design/entry-dropped COPY.md, approved 2026-11-28).
  "entry.tapHeading": ["Open the page", "Mở trang"],
  "entry.tap": ["Tap the tag or scan the QR code to see this page.", "Chạm thẻ hoặc quét mã QR để xem trang này."],
  "entry.inAppHeading": ["Open the page on your phone", "Mở trang bằng điện thoại"],
  "entry.inApp": [
    "The app may have opened an incomplete link. Start again with either of these options.",
    "Có thể liên kết mở trong ứng dụng bị thiếu một phần. Hãy thử lại bằng một trong hai cách dưới đây.",
  ],
  "entry.scanIPhone": [
    "Open Camera on your iPhone, scan the QR code on the card or sign, then tap the link if it appears.",
    "Mở ứng dụng Camera trên iPhone, quét mã QR trên tấm thiệp hoặc bảng. Nếu thấy liên kết hiện ra, hãy chạm vào đó.",
  ],
  "entry.scanAndroid": [
    "Open your Android phone’s camera app, scan the QR code on the card or sign, then tap the link if it appears.",
    "Mở ứng dụng máy ảnh trên điện thoại Android, quét mã QR trên tấm thiệp hoặc bảng. Nếu thấy liên kết hiện ra, hãy chạm vào đó.",
  ],
  "entry.scanPhone": [
    "Open your phone’s camera app, scan the QR code on the card or sign, then tap the link if it appears.",
    "Mở ứng dụng máy ảnh trên điện thoại, quét mã QR trên tấm thiệp hoặc bảng. Nếu thấy liên kết hiện ra, hãy chạm vào đó.",
  ],
  "entry.tapAgain": ["Hold your phone near the tag and open the link if your phone asks.", "Đưa điện thoại lại gần thẻ và mở liên kết nếu điện thoại yêu cầu."],
  "entry.retryHeading": ["Try opening the page again", "Thử mở lại trang"],
  "entry.failed": ["Couldn’t open the page. Check your connection.", "Chưa mở được trang. Hãy kiểm tra kết nối mạng."],
  "entry.memoryOnly": ["This visit won’t be remembered. Tap the tag again next time.", "Lần truy cập này sẽ không được ghi nhớ. Lần sau hãy chạm thẻ lại."],
  "menu.open": ["Open menu", "Mở menu"],
  "menu.close": ["Close menu", "Đóng menu"],
  "nav.home": ["Home", "Trang chủ"],
  "nav.memories": ["Memories", "Kỷ niệm"],
  "nav.together": ["Together", "Bên nhau"],
  "nav.guestbook": ["Wishes", "Lời chúc"],
  "nav.settings": ["Settings", "Cài đặt"],
  "state.loading": ["Loading…", "Đang tải…"],
  "state.readFailed": ["Couldn’t load this. Try again.", "Chưa tải được. Thử lại."],
  "state.retry": ["Try again", "Thử lại"],
  "state.offline": ["You’re offline. Reconnect to continue.", "Bạn đang ngoại tuyến. Kết nối lại để tiếp tục."],
  "state.gone": ["Access is no longer available.", "Quyền truy cập không còn hiệu lực."],
  "list.more": ["Load more", "Tải thêm"],
  "wishes.loaded": ["{n} more wishes", "Đã tải thêm {n} lời chúc"],
  // G6/G7 (guest UI §8; T3.2b). The couple's button, placeholders and sent wording come from their wording; these
  // stand in only where a key has no text in either language.
  "wish.leave": ["Leave a wish", "Gửi lời chúc"],
  "wish.name": ["Display name", "Tên hiển thị"],
  "wish.body": ["Your wish", "Lời chúc của bạn"],
  "wish.nameRequired": ["Enter a display name.", "Nhập tên hiển thị."],
  "wish.bodyRequired": ["Write a wish.", "Viết lời chúc."],
  "wish.nameLong": ["Display name must be 40 characters or fewer.", "Tên hiển thị tối đa 40 ký tự."],
  "wish.bodyLong": ["Wish must be 500 characters or fewer.", "Lời chúc tối đa 500 ký tự."],
  "wish.characters": ["This has a character that can’t be sent, such as a tab or a hidden mark.", "Có ký tự không gửi được, như dấu tab hoặc ký tự ẩn."],
  // T3.2c (privacy design §4.1): the HMAC of the address is kept 24 hours, so the old "never store" line went.
  "wish.privacy": ["To stop spam, we keep a scrambled code made from your network address for 24 hours, never the address itself.", "Để chặn spam, chúng tôi giữ một mã đã mã hóa từ địa chỉ mạng của bạn trong 24 giờ, không lưu chính địa chỉ đó."],
  "wish.consent": ["I agree that my name and wish are stored and shown on this page after approval by {owner}.", "Tôi đồng ý để tên và lời chúc của tôi được lưu và hiển thị trên trang này sau khi {owner} duyệt."],
  "wish.consentLink": ["privacy notice", "thông báo quyền riêng tư"],
  "wish.consentRequired": ["Tick the box to send your wish.", "Đánh dấu ô để gửi lời chúc."],
  "wish.consentAgain": ["We've updated the privacy notice. Please tick again.", "Thông báo quyền riêng tư đã được cập nhật. Vui lòng đánh dấu lại."],
  "wish.send": ["Send wish", "Gửi lời chúc"],
  "wish.sending": ["Sending…", "Đang gửi…"],
  "wish.offline": ["You are offline. Reconnect to continue; your draft is still here.", "Bạn đang ngoại tuyến. Kết nối lại để tiếp tục; bản nháp vẫn còn ở đây."],
  "wish.notSent": ["Not sent. Your draft is still here.", "Chưa gửi được. Bản nháp vẫn còn ở đây."],
  "wish.uncertain": ["We couldn’t confirm whether it was sent.", "Chưa thể xác nhận lời chúc đã được gửi."],
  "wish.discardText": ["Discard this unsent draft? Its content will not be saved.", "Bỏ bản nháp chưa gửi? Nội dung sẽ không được lưu."],
  "wish.keep": ["Keep writing", "Viết tiếp"],
  "wish.discard": ["Discard", "Bỏ nội dung"],
  "wish.sent": ["Wish sent", "Đã gửi lời chúc"],
  "wish.sentBody": ["Thank you. Your wish will appear after approval by {owner}.", "Cảm ơn bạn. Lời chúc sẽ hiển thị sau khi {owner} duyệt."],
  "wish.back": ["Back to wishes", "Về lời chúc"],
  // The daily-limit notice (canvas page 14 "Daily limit notice", Q75): no rule numbers, the exact come-back time.
  "limit.title": ["Thank you for your kind wishes", "Cảm ơn những lời chúc dịu dàng của bạn"],
  "limit.text": ["Your wishes are waiting for approval; come back after this pause to leave a little more kindness.", "Các lời chúc bạn đã gửi đang chờ duyệt; mời bạn trở lại khi khoảng nghỉ này kết thúc để gửi thêm yêu thương nhé."],
  // Not the board's wording: on a shared network the guest may have sent nothing (T3.2b review; owner, Q162).
  "limit.textShared": ["This wish wasn’t sent. Come back after this pause to leave a little more kindness.", "Lời chúc này chưa được gửi. Mời bạn trở lại khi khoảng nghỉ này kết thúc để gửi thêm yêu thương nhé."],
  "limit.at": ["Come back at {time}.", "Mời bạn trở lại lúc {time}."],
  "limit.atNextDay": ["Come back at {time} · next day.", "Mời bạn trở lại lúc {time} · ngày kế tiếp."],
  "limit.in": ["In {h} h {m} min", "Còn {h} giờ {m} phút"],
  "limit.shared": ["People on the same Wi-Fi may share this limit.", "Những người dùng chung Wi-Fi có thể dùng chung giới hạn này."],
  "limit.ok": ["I understand", "Mình hiểu rồi"],
  "limit.view": ["View the wishes", "Xem các lời chúc"],
  "together.one": ["1 place", "1 nơi"],
  "together.count": ["{n} places", "{n} nơi"],
  "together.search": ["Find one of our places", "Tìm một nơi của mình"],
  "together.noMatch": ["No place with that name.", "Không có nơi nào tên như vậy."],
  "together.prev": ["Previous place", "Nơi trước"],
  "together.next": ["Next place", "Nơi tiếp theo"],
  "detail.page": ["Page {n} of {total}", "Trang {n}/{total}"],
  "detail.prev": ["Previous page", "Trang trước"],
  "detail.next": ["Next page", "Trang sau"],
  "detail.contents": ["Contents", "Mục lục"],
  "detail.opening": ["Opening", "Mở đầu"],
  "detail.message": ["Message", "Lời nhắn"],
  "detail.photos": ["Photos", "Ảnh"],
  "detail.video": ["Video", "Video"],
  "detail.voice": ["Voice note", "Lời nhắn thoại"],
  "detail.playVoice": ["Play voice note", "Nghe lời nhắn"],
  "detail.playVideo": ["Play video", "Phát video"],
  "detail.transcript": ["Transcript", "Bản chép lời"],
  "detail.original": ["Shown in the original language.", "Đang hiển thị ngôn ngữ gốc."],
  "detail.gone": ["This memory is no longer available.", "Kỷ niệm này không còn nữa."],
  "detail.back": ["Back to Memories", "Về Kỷ niệm"],
  "home.prev": ["Previous photo", "Ảnh trước"],
  "home.next": ["Next photo", "Ảnh tiếp theo"],
  "home.shortcuts": ["Sections", "Các mục"],
  "home.noPhotos": ["Photos will appear here once the owners add them.", "Ảnh sẽ xuất hiện ở đây khi chủ trang thêm vào."],
  "home.noNote": ["The owners have not added a welcome note yet.", "Chủ trang chưa thêm lời nhắn chào mừng."],
  "home.photo": ["Photo {n} of {total}", "Ảnh {n}/{total}"],
  "settings.close": ["Close", "Đóng"],
  "settings.language": ["Language", "Ngôn ngữ"],
  // T3.3 (editable copy §4 "Language availability"; the G8 language-not-set-up board).
  "settings.notSetUp": ["not set up", "chưa thiết lập"],
  "settings.langNotSetEn": ["English hasn't been set up by the owner yet.", "Chủ trang chưa thiết lập tiếng Anh."],
  "settings.langNotSetVi": ["Vietnamese hasn't been set up by the owner yet.", "Chủ trang chưa thiết lập tiếng Việt."],
  // T3.4 (guest UI §9 Mode, 3D approach §3.2). World joins once it is built and kept.
  "settings.view": ["View", "Chế độ xem"],
  "settings.page": ["Page", "Trang"],
  "settings.static": ["Static", "Tĩnh"],
  "settings.no3d": ["3D isn't available on this device.", "Thiết bị này không hỗ trợ 3D."],
  "settings.reduceOn": ["Turn off Reduce motion to use 3D.", "Tắt Giảm chuyển động để dùng 3D."],
  "settings.motion": ["Reduce motion", "Giảm chuyển động"],
  "settings.usingDevice": ["Using device setting", "Theo cài đặt thiết bị"],
  "settings.useDevice": ["Use device setting", "Dùng cài đặt thiết bị"],
  "settings.corner": ["Menu corner", "Góc menu"],
  "settings.left": ["Top left", "Trên trái"],
  "settings.right": ["Top right", "Trên phải"],
  "settings.saved": ["Saved on this device", "Lưu trên thiết bị này"],
  "settings.visitOnly": ["Applies to this visit only", "Chỉ áp dụng trong lần truy cập này"],
  "theme.title": ["Choose a theme", "Chọn giao diện"],
  "theme.legend": ["Theme", "Giao diện"],
  "theme.help": ["You can change your theme anytime in Settings.", "Bạn có thể đổi giao diện bất cứ lúc nào trong phần Cài đặt."],
  "theme.suggested": ["Suggested", "Được gợi ý"],
  "theme.skip": ["Not now", "Để sau"],
  "theme.continue": ["Continue", "Tiếp tục"],
  "theme.a_dreamy": ["A Dreamy", "A Mơ mộng"],
  "theme.b_cosmic": ["B Cosmic", "B Vũ trụ"],
  "theme.c_cozy": ["C Cozy", "C Ấm áp"],
  "theme.d_elegant": ["D Elegant", "D Thanh lịch"],
} as const;
export type CopyKey = keyof typeof COPY;
export type Lang = "en" | "vi";

export const say = (key: CopyKey, lang: Lang, vars: Record<string, string | number> = {}) =>
  Object.entries(vars).reduce<string>((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), COPY[key][lang === "en" ? 0 : 1]);

// T3.3 (editable copy §4): the wanted language is the saved G8 choice, else the first phone language that is one of
// ours; it is shown only when the page offers it (all its wording published), else the page default, which always is.
export function chooseLang(saved: Lang | undefined, phone: readonly string[], offered: readonly Lang[], fallback: Lang): Lang {
  const wanted = saved ?? phone.map((l) => l.split("-")[0].toLowerCase()).find((l): l is Lang => l === "en" || l === "vi");
  return wanted && offered.includes(wanted) ? wanted : fallback;
}

// Text with two languages (the wording, a note, a title, alt text): the shown language if it has text, else the
// other with its own `lang`, else nothing (owner UI "Guest Home states"; Q67).
export function pickLang(lang: Lang, options: [Lang | null | undefined, string | null | undefined][]) {
  const found = options.find(([l, t]) => l === lang && t) ?? options.find(([l, t]) => l && t);
  return found ? { text: found[1] as string, lang: found[0] as Lang } : null;
}
