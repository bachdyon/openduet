# Rà lỗi app chat (`/duet`)

Chạy trước khi coi một thay đổi ở `apps/duet` hoặc `apps/server/src/duet` là xong. Phần tự động:

```bash
vp test run apps/duet/src/timeline.test.ts
```

Phần còn lại rà tay trong trình duyệt ở cỡ điện thoại (400×860), trên dữ liệu dev. Mỗi dòng là một lỗi
đã gặp hoặc dễ gặp.

## Đăng nhập

- Không cần link ghép: `localhost:5733/duet` trên máy chạy openduet và link `…ts.net:5733/duet` từ thiết
  bị cùng tài khoản Tailscale đều vào thẳng. `curl -X POST` tới `/api/duet/sign-in` với header
  `X-Forwarded-For` hoặc `Tailscale-User-Login` của người khác phải bị từ chối.

## Kênh

- Danh sách kênh chỉ có Mọi thứ và kênh người dùng tạo; không có kênh tự sinh theo dự án.
- Dòng dưới tên kênh ("N việc đang làm", việc gần nhất) chỉ tính việc thư ký kênh đó giao.
- Đổi kênh: chat, dòng "đang làm", nháp và tệp đính kèm đang chọn đều là của kênh mới.
- Phiên trắng: không chạy lượt nào, không "Đang suy nghĩ…"; tin đầu không lộ `<openduet-brief>`.
- Phiên "nhớ việc cũ": thư ký tóm tắt lại, sổ nhớ còn.

## Chat

- Mở app, tải lại, hoặc đổi kênh (kể cả khi kênh trước đang cuộn lên): nằm ở đáy, kể cả kênh
  nhiều ảnh/video tải muộn.
- Mở lại app: tin lần trước hiện ngay rồi mới cập nhật; kênh dài cuộn lên tới tận tin đầu tiên;
  mất mạng rồi có lại thì nối tiếp trong tích tắc, không tải lại cả kênh.
- Enter xuống dòng, chỉ nút gửi mới gửi; nút ↻ giữ nháp của đúng kênh.
- Tin vừa gửi hiện ngay, không lặp khi server trả về; không lộ `[Kênh …]`.
- Đính kèm nhiều tệp: một hàng ô vuông; ảnh lỗi tự tải lại, rồi "Chạm để tải lại".
- Bấm ảnh (trong tin, phiên phụ, kết quả việc): mở to trong app, không ra tab mới; ✕, chạm nền, Esc,
  nút lùi (vuốt lùi, chuột) đều đóng; nút tiến mở lại; chạm vào ảnh không đóng.
- Ảnh viết dạng `![](</đường dẫn.png>)` và ảnh Codex tự vẽ (`~/.codex/generated_images`) hiện được;
  ảnh không tải được thì ẩn, không để khoảng trống.
- Dán một hoặc nhiều ảnh vào ô nhắn (chat chính và phiên phụ): lên khay như ảnh chọn từ máy, không dán chữ lạ.
- Nút ⋮ trên cùng (cả kênh Mọi thứ) có "Tài nguyên": ảnh và video thành lưới ô vuông, link và tệp thành
  dòng, mới nhất trước, lọc theo loại có đếm số. Bấm tệp trên máy thì chép đường dẫn. Video chỉ tải khi
  cuộn gần tới. Màn hình rộng thì mở ở khung bên phải. Nút lọc có biểu tượng, nằm một dòng vuốt ngang; nút góc phải đổi lưới
  sang danh sách (ảnh có ảnh nhỏ, mọi mục một dòng) và nhớ lựa chọn sau khi tải lại.
  Ô video ở lưới có độ dài góc dưới phải (0:07, 4:11, 1:02:09) khi video đã tải tới.
- Trả lời có link tới tệp mp3 trên máy (`[▶ Nghe](/…/01.mp3)`): bấm là phát ngay trong chat, nút đổi
  "❚❚ Dừng", bấm giọng khác thì giọng trước dừng. Ảnh markdown trỏ tới mp3 hiện thanh phát âm thanh.
- Dán chữ dài (trên 1.500 ký tự hoặc 30 dòng): thành thẻ TXT mang tên dòng đầu, ô nhắn vẫn trống;
  gửi đi thì trợ lý đọc được nguyên văn. Dán chữ ngắn vẫn vào thẳng ô nhắn.
- Ảnh và video của agent (dòng ảnh markdown hoặc đường dẫn trong `code`): ảnh hiện ngay, video thành trình phát, chạy và tua được trên điện thoại; file ngoài thư mục dự án không hiện.
- Nút micro cạnh nút Gửi: nói tiếng Việt thì chữ hiện vào ô nhập và nối tiếp chữ đang có; không viết hoa đầu mỗi cụm (trừ tên riêng, chữ viết tắt); bấm lại hoặc Gửi thì dừng.
- Dưới mỗi tin (kênh chat và màn phiên) có nút sao chép cạnh giờ; bấm thì hiện dấu tích. Nhấn giữ chữ là chọn văn bản ngay tại chỗ bằng cách chọn của điện thoại, không mở menu hay màn nào khác.
- Thẻ phiên phụ đúng trạng thái; "Xem kết quả" cuộn tới báo cáo.
- Nhiều điều cần quyết: một thẻ câu hỏi, mỗi điều một câu có mô tả và "Khác…" để tự điền; không có
  danh sách "Cần bạn quyết" trong tin.

## Nút lùi

- Vuốt lùi (hoặc nút lùi chuột) đóng lần lượt: menu kênh, phiên phụ, danh sách Phiên, rồi về tab Chat.
  Ở Chat không còn gì mở: hiện "Vuốt lại lần nữa để thoát"; vuốt tiếp trong 2 giây mới thoát app,
  để quá 2 giây thì lần vuốt sau lại chỉ hiện nhắc. Ảnh đang xem vẫn đóng bằng vuốt lùi như cũ.

## Link video, ảnh trong tin

- Link chữ tới video hay ảnh trên máy (như `[MP4](/đường/dẫn.mp4)`) hiện thành link; bấm là phát
  hoặc xem ngay trong app, vuốt lùi để đóng. Link web thường vẫn mở tab mới.

## Phiên phụ

- Sửa kênh: 12 chấm màu và một ô cầu vồng để tự chọn màu; chấm đang chọn có vòng viền. Màu tối thì
  gợn sóng trên đĩa thành trắng. Lưu xong, tải lại vẫn giữ màu (kể cả màu tự chọn).
- Phiên phụ kết thúc lượt nhưng còn lệnh chạy nền (vd 3 phiên `claude -p`): phiên vẫn hiện "Chạy nền 3
  việc" (đầu phiên, danh sách Phiên, dấu kênh gợn sóng) cho tới khi các lệnh đó xong.
- Dưới mỗi tin (chat và trong phiên phụ) có dòng thời gian nhỏ: "vài giây trước", "3 phút trước",
  "4 giờ trước", "1 ngày 20 giờ trước", "3 ngày trước"; tin của bạn canh phải. Để yên 1 phút thì tự
  cập nhật.
- Kênh có phiên phụ đang làm: dấu ≈ của kênh (danh sách kênh, đầu chat) gợn sóng và màu nháy nhẹ theo nhịp; hết việc thì đứng yên.

- Mở một phiên phụ, bấm tên (có bút chì) để sửa: Enter hoặc bấm ra ngoài thì lưu, tên mới hiện ngay ở đầu
  phiên và trong tab Phiên; Esc hoặc để trống thì giữ tên cũ.

- Phiên phụ còn chạy mà thư ký đã trả lời thêm sau thẻ của nó: cuối chat vẫn có dòng phiên đó đang làm, bấm vào mở phiên.
  Bạn nhắn việc khác sau khi phiên đó bắt đầu lượt đang chạy thì dòng đó không hiện ở cuối chat nữa.

- Phiên lỗi vì Codex đang mở cuộc đó ở app khác: hiện đúng lý do, không tự gửi "làm tiếp… lỗi kết nối";
  đóng ở app kia thì tin đang chờ tự gửi lại.

- Phiên đang chạy: chạm Gửi thì tin chen vào lượt đang chạy; giữ Gửi 2 giây (vòng cam đầy) thì tin
  xếp hàng chờ lượt xong, chỉ gửi một lần. Phiên đã xong: giữ hay chạm đều gửi bình thường.
- Tin đang xếp hàng hiện riêng dưới dòng "đang làm", viền nét đứt, có nút Hủy; bấm Hủy thì tin biến
  mất và agent không nhận. Lượt xong thì tin rời hàng, hiện như tin thường.
- Mở từ chat hoặc tab Phiên; mạng lỗi thì báo và có Thử lại, không kẹt "Đang tải…".
- Dòng "đang làm" / "Xong" chỉ hiện khi tin đã tải.
- Thanh "Xong" nằm ngay sau tin cuối của lượt đó; tin bạn gửi sau khi xong (kể cả tin đang gửi) hiện bên dưới thanh.
- Nút "Hỏi riêng" ở đầu màn phiên mở nhánh ẩn: hỏi về phiên mà phiên chính và thư ký không thấy gì; mở lại vẫn còn cuộc hỏi cũ, nút "Mới" mở nhánh mới từ phiên lúc đó. Gửi kèm ảnh/file được; đang trả lời mà ô trống thì nút gửi thành Dừng, dừng xong không kẹt "đang trả lời".
- Phiên gặp lỗi mà tin cuối bạn gửi chưa có trả lời: cạnh nút copy có nút gửi lại. Bấm thì hỏi xác nhận, gửi thì hiện "Đang gửi lại…", lỗi mạng thì báo và cho thử lại. Gửi lại xong chỉ còn một bản tin, không hiện lặp.
- Mở phiên có nhiều ảnh/video, hoặc nhắn vào phiên: tự cuộn xuống cuối, dòng "đang làm" không bị
  khung soạn tin che; cuộn lên đọc thì không bị kéo xuống khi có tin mới.
- Phiên dài: mở ra chỉ vẽ 30 tin cuối; cuộn gần đầu thì hiện thêm, chỗ đang đọc không nhảy;
  hết tin cũ thì thấy dòng "Thư ký giao lúc…". Cuộn lên xa thì có nút ↓ bên trái, bấm là xuống
  tận cuối (kể cả khi ảnh đang tải), rồi nút tự ẩn.
- Tab Phiên mở sẵn lọc theo kênh đang ở (chip tên kênh), bấm "Tất cả kênh" để xem hết; ở Mọi thứ
  thì hiện tất cả, không có chip.
- Tab Phiên: badge chỉ đếm phiên xong sau lần mở danh sách trước; "Gần đây" xếp theo lúc xong;
  nhãn giờ đọc tự nhiên; xin quyền ghi bằng tiếng Việt.
- Nhắn thẳng vào phiên phụ nhiều lần (không qua thư ký):
  - Thư ký không báo lại kết quả cũ của phiên đó; không có tin "Lượt trước của bạn bị ngắt…" sau
    mỗi lượt bạn nhắn, và chat kênh không có báo cáo lặp cùng nội dung.
  - Thư ký vẫn biết: khoảng 1 phút sau mỗi lượt, đúng **một** câu ngắn ở kênh nói việc đang ở
    bước nào (theo lượt mới nhất, không phải bước cũ), kèm khối Đề xuất mới thay đề xuất đã cũ.
  - Còn đang nhắn với phiên (lượt chưa xong) thì thư ký chưa lên tiếng; nhắn tiếp sau câu đó thì
    lần sau chỉ nói về các lượt mới.
  - Tab Việc và thẻ ở chat không còn hiện đề xuất hay kết quả của bước cũ.
- Tab Máy, mục Trò chuyện, bật "Bấm gợi ý để sửa trước khi gửi": bấm nút gợi ý dưới tin thì chữ
  vào ô nhắn tin, bàn phím bật, chưa gửi và nút vẫn còn. Tắt đi thì bấm là gửi luôn như cũ.
  Đổi trên máy này thì máy kia (tải lại) cũng theo; máy chưa từng đổi giữ lựa chọn cũ của nó.
- Tab Máy, mục Trò chuyện, "Hiện hướng dẫn các tính năng ẩn" mặc định tắt: mở phiên phụ đang chạy
  thì dưới ô nhắn không có dòng "bấm gửi để chen vào…". Bật lên thì dòng đó hiện; giữ 2 giây vẫn
  xếp hàng dù tắt hay bật.
- Nút gợi ý dưới tin có dấu X: bấm X thì gợi ý biến mất ở chat (mọi máy), không gửi gì,
  và cũng rời tab Việc cần làm.
- Lúc thư ký đang trả lời, gợi ý ở chat và ở tab Việc mờ đi, tiêu đề đổi thành "Thư ký đang cập nhật việc còn chờ…";
  trả lời xong thì danh sách mới hiện rõ lại.
- Có phiên bắt đầu hoặc nhận thêm việc sau lúc thư ký viết danh sách gợi ý, và phiên đó đang làm: không hiện gợi ý nào
  (cả chat lẫn tab Việc) cho tới khi thư ký viết danh sách mới.
- Gợi ý có đuôi "(Tên phiên)" nằm dưới đúng phiên đó trong tab Việc; gợi ý của phiên đang làm thì ẩn tới khi phiên dừng.
- Gợi ý có nút bút (khi bấm gợi ý đang là gửi luôn): bấm bút thì chữ vào ô nhắn, chưa gửi.
  Bút và X là hai icon tròn nhạt tách khỏi viên gợi ý, vùng bấm 36px, bấm ngón cái không nhầm.
- Phiên phụ thư ký giao mà xong (hoặc lỗi) thật sự vẫn được báo đúng một lần; lượt do theo dõi
  (monitor) hết hạn không sinh báo cáo mới.
- Video trong báo cáo (dòng ảnh markdown trỏ tới .mp4/.mov/.webm) phát và tua được trên điện thoại,
  kể cả qua Tailscale.

## Việc ở agent khác

- Tab Phiên có nhóm "Ở agent khác": tên phiên, thư mục, agent, giờ; không có phiên của script
  (`claude -p`, `codex exec`), của T3/openduet hay thư mục tạm.
- Bấm một phiên: hiện các lượt cuối, chỉ xem, kể cả file rất lớn; tải nhanh (< 1 giây).
- "Làm tiếp ở kênh …": sang đúng kênh của dự án (không có thì Mọi thứ), điền sẵn câu ngắn, không tự gửi.
- Kênh mới: gợi ý thư mục đang làm chưa có kênh; bấm điền tên và dự án; lưu thì tạo dự án đúng thư mục.
- Hỏi thư ký về việc làm ngoài openduet: trả lời từ chỉ mục, không dán nguyên chỉ mục; chỉ đọc bản tóm
  tắt phiên khi cần; làm tiếp thì mở phiên phụ trỏ tới bản tóm tắt và file gốc.
- Máy không có Claude Code/Codex/Cursor/Grok: app vẫn chạy, nhóm "Ở agent khác" không hiện.

## Tab khác

- Việc cần làm: mở ra đúng kênh đang chat; hai nhóm gập được "Quan trọng · N" và "Đang làm"; phiên xong mà thư ký chưa báo nằm ở Đang làm với "thư ký đang xem kết quả"; thư ký báo rồi thì lên Quan trọng kèm thẻ kết quả (video/ảnh/trang/tài liệu) từ lời báo; mở việc, bấm thẻ hoặc nhắn sau lời báo thì việc rời Việc (vẫn còn ở Phiên); việc giao cùng lượt thành dòng cha có dòng con; "Tất cả kênh" ghi tên kênh mỗi việc; ô tìm hiện danh sách phẳng; ô thêm việc.
- Server khởi động lại giữa lúc thư ký đang chạy: trong vài phút log có "openduet re-sent unreported sub-session ends" và thư ký báo các phiên đã xong.
- Máy: trợ lý, thông báo, giờ yên lặng và giờ bản tin khớp với server.
- Máy, mục Trợ lý: mỗi trợ lý một hàng, bên phải là một cột badge rộng bằng nhau, mỗi khung một badge:
  vòng nhỏ, tên khung (5 giờ, Tuần, hoặc model như Fable) và "N%"/"Hết" (số nằm ngoài vòng). Nền
  badge xanh, từ 70% vàng, từ 90% đỏ; "–" nền xám khi khung 5 giờ chưa có số. Dưới tên một dòng ngắn:
  "Hết tuần · CN 05:50" (đỏ) hoặc "Làm mới T2 23:00", không xuống dòng ở cỡ điện thoại.
- Kênh nằm cố định bên trái; thanh tab nằm dưới ô nhắn tin ở cột chat, rộng như trên điện thoại; không có nút ☰.
  Mở khung Phiên bên phải thì nút Phiên chỉ đậm icon và có chấm nhỏ, không tô nền; chỉ tab đang xem ở cột chat được tô.
- Bấm Phiên hoặc mở một phiên: phiên hiện ở khung bên phải, chat và ô nhắn vẫn dùng được. Bấm Phiên lần nữa để đóng.
- Kéo mép cột kênh và mép khung phiên để đổi độ rộng; tải lại trang vẫn giữ. Bấm đúp mép để về mặc định.
- Thu hẹp cửa sổ dưới 1100px thì về đúng bố cục điện thoại.
- Kênh chat và màn phiên chỉ vẽ 30 tin gần nhất; cuộn gần đầu thì vẽ thêm, giữ nguyên chỗ đang đọc.
- Cuộn lên đọc tin cũ trong kênh chat, mở một phiên phụ rồi bấm quay lại: kênh về đúng chỗ đang đọc.
- Mở lại bất kỳ phiên nào (kể cả phiên đã cuộn lên đọc dở): luôn hiện tin nhắn cuối cùng.
- Đọc bằng micro: ngừng nói chừng một giây thì đoạn vừa nói được sửa theo ngữ cảnh cuộc trò chuyện (dùng mô hình dọn bản ghi trong cài đặt máy chủ, agent nào cũng được); ghi chú "Đã sửa theo ngữ cảnh: …" hiện trên ô nhắn; gõ sửa thì chữ của người dùng thắng, ghi chú ẩn.
- Cuộn qua một câu trả lời dài có dòng phiên phụ ở đầu: dòng phiên (tên, trạng thái, "Cho câu") nổi thành một thẻ chung rộng hết cột (nhiều phiên thì cách nhau bằng đường kẻ mờ) ngay dưới thanh trên cùng cho tới hết câu trả lời đó, rồi nhường cho dòng phiên kế tiếp; bấm vào vẫn mở phiên.
- Khi thư ký (kênh chat) hoặc phiên phụ (màn phiên) đang chạy và ô nhắn trống: nút gửi thành nút dừng (ô vuông); bấm thì dừng lượt đó. Gõ chữ hoặc đính kèm file thì nút trở lại thành Gửi; chạy xong thì luôn là Gửi.
