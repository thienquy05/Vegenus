// P1 Privacy & cookies (T3.2c; privacy design §2, §3.4): fixed text, kind D, the same on every copy, naming no one
// (§3.3). Approved on the P1 boards; the storage names follow the code (§2). [en, vi] pairs.
export type Pair = readonly [en: string, vi: string];

// The notice version and its date. The database requires this version with each wish (privacy_notice_version());
// a change that needs new consent bumps both, in a new migration.
export const PRIVACY = { version: 2, updated: "2026-12-09" } as const;

// The guest's saved settings on the device (the table's row; guest-app writes it, /privacy reads its language).
export const PREFS_KEY = "vegenus_prefs";

export const NOTICE = {
  title: ["Privacy & cookies", "Quyền riêng tư & cookie"],
  updated: ["Last updated {date}", "Cập nhật lần cuối {date}"],
  contents: ["Contents", "Nội dung"],
  header: ["Privacy", "Quyền riêng tư"],
  back: ["Back", "Quay lại"],
  sections: [
    {
      heading: ["Who we are", "Chúng tôi là ai"],
      table: false,
      blocks: [
        [
          "This is a personal, non-commercial page made by the couple who run it, for family and friends.",
          "Đây là trang cá nhân, phi thương mại do cặp đôi quản lý trang này tạo cho gia đình và bạn bè.",
        ],
      ],
    },
    {
      heading: ["What we collect", "Chúng tôi thu thập gì"],
      table: false,
      blocks: [
        [
          "For a wish, we collect the name you type, your message, language, time and consent. For a Member account, we collect your email, display name, password and email choices. Our sign-in provider stores your password in a scrambled form.",
          "Với lời chúc, chúng tôi thu thập tên bạn nhập, nội dung, ngôn ngữ, thời gian và sự đồng ý của bạn. Với tài khoản Thành viên, chúng tôi thu thập email, tên hiển thị, mật khẩu và lựa chọn nhận email. Nhà cung cấp đăng nhập lưu mật khẩu dưới dạng đã mã hóa.",
        ],
        [
          "For email updates, we collect your email, language and consent. We keep a scrambled code made from your network address and a random device ID for 24 hours, only to stop spam and code guessing. We also store what the couple uploads about themselves.",
          "Để gửi tin cập nhật qua email, chúng tôi thu thập email, ngôn ngữ và sự đồng ý của bạn. Chúng tôi giữ một mã đã mã hóa từ địa chỉ mạng và một mã thiết bị ngẫu nhiên trong 24 giờ, chỉ để chặn spam và dò mã. Chúng tôi cũng lưu nội dung cặp đôi tải lên về chính họ.",
        ],
        [
          "We never ask for your birthday, location, contacts or photos.",
          "Chúng tôi không bao giờ yêu cầu ngày sinh, vị trí, danh bạ hoặc ảnh của bạn.",
        ],
      ],
    },
    {
      heading: ["Why", "Vì sao"],
      table: false,
      blocks: [
        [
          "We use this data to show the page, publish wishes after approval, send email you asked for, stop spam and keep the page secure. Nothing is sold, used for ads or used to build a profile of you.",
          "Chúng tôi dùng dữ liệu để hiển thị trang, đăng lời chúc sau khi duyệt, gửi email bạn yêu cầu, chặn spam và bảo vệ trang. Không có dữ liệu nào được bán, dùng cho quảng cáo hoặc lập hồ sơ về bạn.",
        ],
      ],
    },
    {
      heading: ["Cookies and storage", "Cookie và lưu trữ"],
      table: true,
      blocks: [
        [
          "We don't use analytics or advertising cookies, so there is nothing to accept or refuse. If that changes, we will ask first.",
          "Chúng tôi không dùng cookie phân tích hoặc quảng cáo, nên không có gì cần chấp nhận hay từ chối. Nếu điều đó thay đổi, chúng tôi sẽ hỏi trước.",
        ],
        [
          "We don't track you across sites, so a Do Not Track signal changes nothing here.",
          "Chúng tôi không theo dõi bạn trên các trang khác, nên tín hiệu Do Not Track không làm thay đổi điều gì ở đây.",
        ],
        [
          "We do not use analytics, advertising, social widgets, session recordings or fingerprinting. Fonts and scripts are not loaded from other sites: the fonts are served by this site.",
          "Chúng tôi không dùng công cụ phân tích, quảng cáo, tiện ích mạng xã hội, ghi lại phiên truy cập hoặc nhận dạng thiết bị bằng dấu vân tay. Phông chữ và mã lệnh không được tải từ trang khác: phông chữ do chính trang này cung cấp.",
        ],
      ],
    },
    {
      heading: ["Who sees it", "Ai thấy thông tin"],
      table: false,
      blocks: [
        [
          "Guests see only approved wishes: the name and message. The couple sees pending wishes, Members and subscribers. Services run the site on our behalf: Vercel for hosting; Supabase for the database, sign-in and files; Resend for email, once email starts.",
          "Khách chỉ thấy tên và nội dung lời chúc đã duyệt. Cặp đôi thấy lời chúc chờ duyệt, Thành viên và người đăng ký email. Các dịch vụ vận hành trang thay chúng tôi gồm Vercel để lưu trữ trang; Supabase cho cơ sở dữ liệu, đăng nhập và tệp; Resend cho email, khi tính năng email bắt đầu hoạt động.",
        ],
        [
          "Their servers may be outside Vietnam. Nobody else sees the data unless the law requires it.",
          "Máy chủ của các dịch vụ này có thể nằm ngoài Việt Nam. Không ai khác được xem dữ liệu, trừ khi pháp luật yêu cầu.",
        ],
      ],
    },
    {
      heading: ["How long", "Lưu bao lâu"],
      table: false,
      blocks: [
        [
          "Approved and pending wishes stay until the couple deletes them or you ask us to delete them. Rejected wishes stay for 30 days. Spam-protection codes and unconfirmed email-updates sign-ups stay for 24 hours.",
          "Lời chúc đã duyệt và chờ duyệt được lưu đến khi cặp đôi xóa hoặc bạn yêu cầu xóa. Lời chúc bị từ chối được lưu 30 ngày. Mã chống spam và đăng ký nhận tin chưa xác nhận được lưu 24 giờ.",
        ],
        [
          "Unfinished Member sign-ups stay for at most 30 minutes, or until a half-finished account is cleaned up. Unsubscribed addresses stay for 30 days. After that, only a scrambled code stays so we do not add you again by mistake. Email records stay for 90 days, without the address.",
          "Đăng ký Thành viên chưa hoàn tất được lưu tối đa 30 phút, hoặc đến khi tài khoản tạo dở được dọn dẹp. Địa chỉ đã hủy đăng ký được lưu 30 ngày. Sau đó chỉ giữ mã đã mã hóa để tránh thêm lại bạn do nhầm lẫn. Nhật ký email được lưu 90 ngày, không kèm địa chỉ.",
        ],
        [
          "Of a deleted page's public address, only a scrambled code stays. It can confirm an address someone already knows, but it cannot list or reveal any address, so that address can never open someone else's page.",
          "Với địa chỉ công khai của trang đã xóa, chỉ giữ lại một mã đã mã hóa từ địa chỉ đó. Mã này có thể xác nhận một địa chỉ mà ai đó đã biết, nhưng không thể liệt kê hay tiết lộ địa chỉ nào, nên địa chỉ đó không bao giờ mở được trang của người khác.",
        ],
        [
          "Hosting and database logs stay for at most 30 days where the service lets us set this, and never more than 90 days.",
          "Nhật ký lưu trữ trang và cơ sở dữ liệu được giữ tối đa 30 ngày khi dịch vụ cho phép cài đặt, và không bao giờ quá 90 ngày.",
        ],
        [
          "When the page is deleted, its content and accounts are removed at once. Files and sign-in records follow as soon as the cleanup job confirms them. Email updates for the page stop, and its subscriber list, including the scrambled codes of unsubscribed addresses, is deleted with it.",
          "Khi trang bị xóa, nội dung và tài khoản của trang được xóa ngay. Tệp và bản ghi đăng nhập được xóa tiếp khi tác vụ dọn dẹp xác nhận. Tin cập nhật qua email của trang dừng lại, và danh sách người đăng ký, kể cả mã đã mã hóa của địa chỉ đã hủy đăng ký, được xóa cùng trang.",
        ],
      ],
    },
    {
      heading: ["Your choices", "Quyền của bạn"],
      table: false,
      blocks: [
        [
          "You can ask to see, correct or delete what you sent, withdraw consent, or ask what we hold about you. Deleting a wish withdraws its consent. Every email has an unsubscribe link. Members can remove their account through the couple.",
          "Bạn có thể yêu cầu xem, sửa hoặc xóa nội dung đã gửi, rút lại sự đồng ý hoặc hỏi chúng tôi đang giữ thông tin gì về bạn. Xóa lời chúc là rút lại sự đồng ý cho lời chúc đó. Mỗi email đều có liên kết hủy đăng ký. Thành viên có thể nhờ cặp đôi xóa tài khoản.",
        ],
        [
          "Ask the couple who run this page. They answer within 30 days. Withdrawing consent does not undo what was lawfully done before. If something goes wrong with your data, we will tell you as the law requires.",
          "Hãy hỏi trực tiếp cặp đôi quản lý trang này. Họ trả lời trong 30 ngày. Việc rút lại sự đồng ý không hủy những gì đã được thực hiện hợp pháp trước đó. Nếu dữ liệu của bạn gặp sự cố, chúng tôi sẽ thông báo theo yêu cầu của pháp luật.",
        ],
      ],
    },
    {
      heading: ["Children", "Trẻ em"],
      table: false,
      blocks: [
        [
          "This page is not meant for children. If you are under 16, ask a parent or guardian before leaving a wish or an email. If we learn that a child under 13 sent something, we delete it.",
          "Trang này không dành cho trẻ em. Nếu dưới 16 tuổi, hãy hỏi cha mẹ hoặc người giám hộ trước khi gửi lời chúc hoặc email. Nếu biết trẻ dưới 13 tuổi đã gửi nội dung, chúng tôi sẽ xóa nội dung đó.",
        ],
      ],
    },
    {
      heading: ["Changes", "Thay đổi"],
      table: false,
      blocks: [
        [
          "The date at the top shows when this notice was last updated. If a change needs new consent, we will ask you again.",
          "Ngày ở đầu trang cho biết lần cập nhật gần nhất của thông báo này. Nếu thay đổi cần sự đồng ý mới, chúng tôi sẽ hỏi lại bạn.",
        ],
      ],
    },
  ],
  table: {
    caption: [
      "Cookies and browser storage",
      "Cookie và lưu trữ trong trình duyệt",
    ],
    head: [
      ["Name", "Tên"],
      ["Kind", "Loại"],
      ["Set by", "Được đặt bởi"],
      ["Why", "Lý do"],
      ["How long", "Thời hạn"],
      ["Needed?", "Có cần thiết?"],
    ],
    rows: [
      [
        ["vegenus_g", "vegenus_g"],
        [
          "Cookie, HttpOnly, Secure, SameSite=Lax",
          "Cookie, HttpOnly, Secure, SameSite=Lax",
        ],
        [
          "Our server, after a tag tap or QR scan.",
          "Máy chủ của chúng tôi, sau khi chạm thẻ hoặc quét QR.",
        ],
        [
          "Remembers the guest link so the page opens again without a new tap.",
          "Nhớ liên kết khách để mở lại trang mà không cần chạm thẻ lần nữa.",
        ],
        ["30 days.", "30 ngày."],
        [
          "Strictly necessary: the service the guest asked for.",
          "Rất cần thiết: dịch vụ khách đã yêu cầu.",
        ],
      ],
      [
        ["vegenus_d", "vegenus_d"],
        [
          "Cookie, HttpOnly, Secure, SameSite=Lax",
          "Cookie, HttpOnly, Secure, SameSite=Lax",
        ],
        [
          "Our server, at the token exchange, when a wish is sent or limited, when an invite code is checked, or when someone signs up for email updates.",
          "Máy chủ của chúng tôi, khi đổi mã truy cập, khi một lời chúc được gửi hay bị giới hạn, khi kiểm tra mã mời, hoặc khi đăng ký nhận tin cập nhật qua email.",
        ],
        [
          "A random ID only for spam limits: 3 wishes per device per 24 hours, 3 email-updates sign-ups per device per 24 hours, and 5 wrong invite-code tries per device per hour. It identifies nothing outside this site.",
          "Mã ngẫu nhiên chỉ để giới hạn spam: 3 lời chúc mỗi thiết bị trong 24 giờ, 3 lần đăng ký nhận tin qua email mỗi thiết bị trong 24 giờ, và 5 lần nhập sai mã mời mỗi thiết bị trong một giờ. Mã không nhận dạng gì ngoài trang này.",
        ],
        ["24 hours from its last use.", "24 giờ kể từ lần dùng cuối."],
        ["Strictly necessary: security.", "Rất cần thiết: bảo mật."],
      ],
      [
        ["sb-…-auth-token (owner)", "sb-…-auth-token (chủ trang)"],
        [
          "Cookie, HttpOnly, Secure, SameSite=Lax",
          "Cookie, HttpOnly, Secure, SameSite=Lax",
        ],
        [
          "Supabase Auth, through our server.",
          "Supabase Auth, qua máy chủ của chúng tôi.",
        ],
        ["Keeps the couple signed in.", "Giữ cặp đôi đăng nhập."],
        [
          "Until the browser closes, or 30 days from sign-in when “Keep me signed in” is ticked.",
          "Đến khi đóng trình duyệt, hoặc 30 ngày kể từ khi đăng nhập nếu chọn “Duy trì đăng nhập”.",
        ],
        [
          "Strictly necessary for the session; the 30 days only with your consent (the checkbox).",
          "Rất cần thiết cho phiên đăng nhập; 30 ngày chỉ khi bạn đồng ý (ô “Duy trì đăng nhập”).",
        ],
      ],
      [
        ["sb-…-auth-token (Member)", "sb-…-auth-token (Thành viên)"],
        [
          "Cookie, HttpOnly, Secure, SameSite=Lax",
          "Cookie, HttpOnly, Secure, SameSite=Lax",
        ],
        [
          "Supabase Auth, through our server.",
          "Supabase Auth, qua máy chủ của chúng tôi.",
        ],
        ["Keeps a registered guest (Member) signed in.", "Giữ trạng thái đăng nhập cho khách đã đăng ký (Thành viên)."],
        [
          "Until the browser closes, or 30 days from sign-in when “Keep me signed in” is ticked.",
          "Đến khi đóng trình duyệt, hoặc 30 ngày kể từ khi đăng nhập nếu chọn “Duy trì đăng nhập”.",
        ],
        [
          "Strictly necessary for the session; the 30 days only with your consent (the checkbox).",
          "Rất cần thiết cho phiên đăng nhập; 30 ngày chỉ khi bạn đồng ý (ô “Duy trì đăng nhập”).",
        ],
      ],
      [
        ["sb-…-auth-token.0, .1 …", "sb-…-auth-token.0, .1 …"],
        [
          "Cookie, HttpOnly, Secure, SameSite=Lax",
          "Cookie, HttpOnly, Secure, SameSite=Lax",
        ],
        [
          "Supabase Auth, when a session is too large for one cookie.",
          "Supabase Auth, khi phiên quá lớn cho một cookie.",
        ],
        [
          "Parts of the same sign-in cookie.",
          "Các phần của cùng một cookie đăng nhập.",
        ],
        [
          "Same lifetime as the sign-in cookie they split.",
          "Cùng thời hạn với cookie đăng nhập được chia nhỏ.",
        ],
        [
          "Strictly necessary: the sign-in.",
          "Rất cần thiết: đăng nhập.",
        ],
      ],
      [
        ["vegenus_keep", "vegenus_keep"],
        [
          "Cookie, HttpOnly, Secure, SameSite=Lax",
          "Cookie, HttpOnly, Secure, SameSite=Lax",
        ],
        [
          "Our server, only when “Keep me signed in” is ticked.",
          "Máy chủ của chúng tôi, chỉ khi chọn “Duy trì đăng nhập”.",
        ],
        [
          "Remembers which sign-in you asked to keep, so its cookie lasts beyond this browser session.",
          "Nhớ lần đăng nhập bạn muốn duy trì, để cookie đăng nhập vẫn còn sau khi đóng trình duyệt.",
        ],
        ["30 days from sign-in; removed when you sign out.", "30 ngày kể từ khi đăng nhập; xóa khi bạn đăng xuất."],
        [
          "Set at your request: the sign-in you asked to keep.",
          "Đặt theo yêu cầu của bạn: lần đăng nhập bạn muốn duy trì.",
        ],
      ],
      [
        ["vegenus_owner_language", "vegenus_owner_language"],
        ["Cookie, Secure, SameSite=Lax", "Cookie, Secure, SameSite=Lax"],
        [
          "The page, when someone picks EN or VI on the sign-in page, or the couple in their area.",
          "Trang này, khi ai đó chọn EN hoặc VI ở trang đăng nhập, hoặc cặp đôi chọn trong khu vực quản lý.",
        ],
        [
          "Remembers the language of the couple's sign-in page and area. It holds only “en” or “vi”.",
          "Nhớ ngôn ngữ của trang đăng nhập và khu vực quản lý. Cookie chỉ chứa “en” hoặc “vi”.",
        ],
        ["1 year.", "1 năm."],
        ["Strictly necessary: a preference the couple sets.", "Rất cần thiết: lựa chọn do cặp đôi đặt."],
      ],
      [
        ["vegenus_prefs (local storage)", "vegenus_prefs (lưu trữ cục bộ)"],
        [
          "Browser storage, never sent to a server",
          "Lưu trong trình duyệt, không gửi đến máy chủ",
        ],
        ["The page.", "Trang này."],
        [
          "Language, theme, view mode, reduce motion, intro animations and menu corner.",
          "Ngôn ngữ, giao diện, chế độ xem, giảm chuyển động, hiệu ứng mở đầu và góc menu.",
        ],
        [
          "Until cleared in the browser.",
          "Đến khi xóa trong trình duyệt.",
        ],
        [
          "Strictly necessary: preferences the visitor sets.",
          "Rất cần thiết: lựa chọn do khách đặt.",
        ],
      ],
      [
        ["vegenus:intro:… (local storage)", "vegenus:intro:… (lưu trữ cục bộ)"],
        ["Browser storage, never sent", "Lưu trong trình duyệt, không gửi đi"],
        ["The page.", "Trang này."],
        [
          "Which intro animations this page already showed on this device, one entry per page address. Used by \"First time only\".",
          "Những hiệu ứng mở đầu trang này đã phát trên thiết bị này, mỗi địa chỉ trang một mục. Dùng cho \"Chỉ lần đầu\".",
        ],
        ["Until cleared in the browser.", "Đến khi xóa trong trình duyệt."],
        ["Strictly necessary: carries out the visitor's intro choice.", "Rất cần thiết: thực hiện lựa chọn hiệu ứng mở đầu của khách."],
      ],
      [
        [
          "vegenus_updates_dismissed, vegenus_invite_dismissed (local storage)",
          "vegenus_updates_dismissed, vegenus_invite_dismissed (lưu trữ cục bộ)",
        ],
        ["Browser storage, never sent", "Lưu trong trình duyệt, không gửi đi"],
        ["The page, when you choose it after a wish.", "Trang này, khi bạn chọn sau khi gửi lời chúc."],
        [
          "Remembers Not now, so the email updates or sign-in card stops showing after each wish.",
          "Nhớ lựa chọn Để sau, nên thẻ nhận tin qua email hoặc thẻ đăng nhập không hiện lại sau mỗi lời chúc.",
        ],
        ["Until cleared in the browser.", "Đến khi xóa trong trình duyệt."],
        ["Strictly necessary: preferences the visitor sets.", "Rất cần thiết: lựa chọn do khách đặt."],
      ],
      [
        ["vegenus_said (session storage)", "vegenus_said (lưu trữ phiên)"],
        ["Browser storage, never sent", "Lưu trong trình duyệt, không gửi đi"],
        ["The page, at sign-in or sign-out.", "Trang này, khi đăng nhập hoặc đăng xuất."],
        ["Shows “You’re signed in/out.” on the next page.", "Hiện “Bạn đã đăng nhập/đăng xuất.” ở trang tiếp theo."],
        [
          "Removed when that page opens, at most until the tab closes.",
          "Xóa khi trang đó mở, chậm nhất là khi đóng thẻ.",
        ],
        ["Strictly necessary.", "Rất cần thiết."],
      ],
      [
        ["Guest link in memory", "Liên kết khách trong bộ nhớ"],
        ["Page memory only", "Chỉ trong bộ nhớ trang"],
        [
          "The page, when cookies are blocked.",
          "Trang này, khi cookie bị chặn.",
        ],
        ["Lets that one visit work.", "Cho phép lần truy cập đó hoạt động."],
        ["Until the tab closes.", "Đến khi đóng thẻ trình duyệt."],
        ["Strictly necessary.", "Rất cần thiết."],
      ],
      [
        ["Guest link in the address bar", "Liên kết khách trên thanh địa chỉ"],
        [
          "The #… part of the URL, left only when cookies are blocked.",
          "Phần #… của URL, chỉ giữ khi cookie bị chặn.",
        ],
        ["The browser.", "Trình duyệt."],
        [
          "Lets a reload or “Open in browser” work.",
          "Cho phép tải lại hoặc “Mở trong trình duyệt” hoạt động.",
        ],
        [
          "As long as the browser keeps the address in history or restores the tab. The browser controls this, not us.",
          "Đến khi trình duyệt không còn giữ địa chỉ trong lịch sử hoặc khôi phục thẻ. Trình duyệt quyết định điều này, không phải chúng tôi.",
        ],
        ["Strictly necessary.", "Rất cần thiết."],
      ],
    ],
  },
} as const;
