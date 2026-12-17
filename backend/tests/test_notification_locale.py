import string

from app.i18n import VI, amount, tr
from app.seed import ALICE
from tests.conftest import auth
from tests.test_platform import PATH
from tests.test_security_notifications import drain, inbox


def test_notifications_use_the_recipient_language_at_delivery(client, headers):
    ops = auth(client, "operator@example.test")
    url = f"{PATH}/ops/accounts/{ALICE}"
    assert (
        client.patch(PATH + "/auth/me", headers=headers, json={"locale": "vi"}).status_code == 200
    )
    assert (
        client.post(url + "/freeze", headers=ops, json={"reason": "RISK_REVIEW"}).status_code == 200
    )
    drain()
    # Switching back changes later notices only; delivered text is kept as written.
    assert (
        client.patch(PATH + "/auth/me", headers=headers, json={"locale": "en"}).status_code == 200
    )
    assert (
        client.post(url + "/unfreeze", headers=ops, json={"reason": "RISK_REVIEW"}).status_code
        == 200
    )
    drain()
    [unfrozen, frozen] = inbox(client, headers, "ACCOUNT_STATUS")
    assert frozen == (
        "Tài khoản bị đóng băng",
        "Chiều chuyển đi của tài khoản DEMO-100001 đang tạm dừng để rà soát rủi ro. "
        "Tiền vào vẫn nhận bình thường.",
    )
    assert unfrozen[0] == "Account unfrozen"


def test_translation_keeps_placeholders_and_falls_back_to_english():
    fields = lambda text: sorted(f for _, f, _, _ in string.Formatter().parse(text) if f)  # noqa: E731
    for english, vietnamese in VI.items():
        assert fields(english) == fields(vietnamese), english
    assert tr("vi", "Not in the dictionary {x}", x=1) == "Not in the dictionary 1"
    assert tr("en", "Account frozen") == "Account frozen"
    # Braces in user text are data, not placeholders.
    assert tr("vi", "Re: {subject}. Open Support to read the answer.", subject="{oops}") == (
        "Về: {oops}. Mở mục Hỗ trợ để đọc câu trả lời."
    )
    assert amount(1150000, "vi") == "1.150.000"
    assert amount(1150000, "en") == "1,150,000"
