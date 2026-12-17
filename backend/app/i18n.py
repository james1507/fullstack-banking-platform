"""Notification text in the recipient's language.

The English template is the key, like the web app's dictionary, so a missing
Vietnamese entry falls back to English instead of failing delivery.
"""

VI = {
    # Transfers and schedules
    "Transfer posted": "Giao dịch đã ghi sổ",
    "An internal demo transfer was committed. View its receipt for details.": (
        "Một giao dịch demo nội bộ đã hoàn tất. Xem biên nhận để biết chi tiết."
    ),
    "Scheduled transfer succeeded": "Chuyển tiền theo lịch thành công",
    "Scheduled transfer failed": "Chuyển tiền theo lịch thất bại",
    "View schedule execution history for the committed outcome or rejection reason.": (
        "Xem lịch sử chạy của lịch để biết kết quả hoặc lý do bị từ chối."
    ),
    # Account status
    "Account unfrozen": "Tài khoản đã được bỏ đóng băng",
    "Outgoing transfers from {number} are available again.": (
        "Tài khoản {number} đã có thể chuyển tiền đi trở lại."
    ),
    "Account frozen": "Tài khoản bị đóng băng",
    "Outgoing transfers from {number} are paused {why}. Incoming money still arrives.": (
        "Chiều chuyển đi của tài khoản {number} đang tạm dừng {why}. Tiền vào vẫn nhận bình thường."
    ),
    "at your request": "theo yêu cầu của bạn",
    "for a risk review": "để rà soát rủi ro",
    "for a controlled test": "cho một đợt thử nghiệm có kiểm soát",
    "by operations": "bởi bộ phận vận hành",
    # Support and security
    "Support replied": "Bộ phận hỗ trợ đã trả lời",
    "Re: {subject}. Open Support to read the answer.": (
        "Về: {subject}. Mở mục Hỗ trợ để đọc câu trả lời."
    ),
    "Password changed": "Đã đổi mật khẩu",
    "Your password was changed and {count} other device(s) were signed out. "
    "If this was not you, contact the bank.": (
        "Mật khẩu của bạn đã được đổi và {count} thiết bị khác đã bị đăng xuất. "
        "Nếu không phải bạn, hãy liên hệ ngân hàng."
    ),
    "Device signed out": "Thiết bị đã bị đăng xuất",
    "{count} device(s) were signed out of your account from Settings.": (
        "{count} thiết bị đã bị đăng xuất khỏi tài khoản của bạn từ mục Cài đặt."
    ),
    # Budgets
    "Budget alert": "Cảnh báo ngân sách",
    "A budget you have since removed reached a threshold.": (
        "Một ngân sách bạn đã xoá từng chạm ngưỡng cảnh báo."
    ),
    "Budget exceeded": "Vượt ngân sách",
    "Budget 80% used": "Đã dùng 80% ngân sách",
    "{name} spending for {month} reached {spent} of {limit} VND.": (
        "Chi tiêu {name} tháng {month} đã đạt {spent} trên {limit} VND."
    ),
}


def tr(locale: str, english: str, **values) -> str:
    # Values are substituted once, so braces inside user text (a subject, a name) stay literal.
    template = VI.get(english, english) if locale == "vi" else english
    return template.format(**values)


def amount(value: int, locale: str) -> str:
    grouped = f"{value:,}"
    return grouped.replace(",", ".") if locale == "vi" else grouped
