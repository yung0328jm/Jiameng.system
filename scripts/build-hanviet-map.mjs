import fs from 'fs'

const csvPath = process.argv[2]
const outPath = process.argv[3]
const t = fs.readFileSync(csvPath, 'utf8')

const prefer = {
  陳: 'Trần', 刘: 'Lưu', 劉: 'Lưu', 陶: 'Đào', 范: 'Phạm', 黄: 'Hoàng', 黃: 'Hoàng',
  王: 'Vương', 李: 'Lý', 张: 'Trương', 張: 'Trương', 吴: 'Ngô', 吳: 'Ngô', 蔡: 'Thái',
  林: 'Lâm', 郑: 'Trịnh', 鄭: 'Trịnh', 杨: 'Dương', 楊: 'Dương', 赵: 'Triệu', 趙: 'Triệu',
  周: 'Chu', 徐: 'Từ', 孙: 'Tôn', 孫: 'Tôn', 马: 'Mã', 馬: 'Mã', 朱: 'Chu', 胡: 'Hồ',
  郭: 'Quách', 何: 'Hà', 高: 'Cao', 罗: 'La', 羅: 'La', 梁: 'Lương', 宋: 'Tống',
  谢: 'Tạ', 謝: 'Tạ', 韩: 'Hàn', 韓: 'Hàn', 唐: 'Đường', 冯: 'Phùng', 馮: 'Phùng',
  于: 'Vu', 董: 'Đổng', 萧: 'Tiêu', 蕭: 'Tiêu', 程: 'Trình', 曹: 'Tào', 袁: 'Viên',
  邓: 'Đặng', 鄧: 'Đặng', 许: 'Hứa', 許: 'Hứa', 傅: 'Phó', 沈: 'Thẩm', 曾: 'Tăng',
  彭: 'Bành', 吕: 'Lữ', 呂: 'Lữ', 苏: 'Tô', 蘇: 'Tô', 卢: 'Lư', 盧: 'Lư', 蒋: 'Tưởng',
  蔣: 'Tưởng', 贾: 'Giả', 賈: 'Giả', 丁: 'Đinh', 魏: 'Ngụy', 薛: 'Tiết', 叶: 'Diệp',
  葉: 'Diệp', 阎: 'Diêm', 閻: 'Diêm', 余: 'Dư', 潘: 'Phan', 杜: 'Đỗ', 戴: 'Đái',
  夏: 'Hạ', 钟: 'Chung', 鍾: 'Chung', 汪: 'Uông', 田: 'Điền', 任: 'Nhâm', 姜: 'Khương',
  方: 'Phương', 石: 'Thạch', 姚: 'Diêu', 谭: 'Đàm', 譚: 'Đàm', 廖: 'Liệu', 邹: 'Trâu',
  鄒: 'Trâu', 熊: 'Hùng', 金: 'Kim', 陆: 'Lục', 陸: 'Lục', 郝: 'Hách', 孔: 'Khổng',
  白: 'Bạch', 崔: 'Thôi', 康: 'Khang', 毛: 'Mao', 邱: 'Khâu', 秦: 'Tần', 江: 'Giang',
  史: 'Sử', 顾: 'Cố', 顧: 'Cố', 侯: 'Hầu', 邵: 'Thiệu', 孟: 'Mạnh', 龙: 'Long', 龍: 'Long',
  万: 'Vạn', 萬: 'Vạn', 段: 'Đoạn', 雷: 'Lôi', 钱: 'Tiền', 錢: 'Tiền', 汤: 'Thang',
  湯: 'Thang', 易: 'Dịch', 常: 'Thường', 武: 'Vũ', 乔: 'Kiều', 喬: 'Kiều', 贺: 'Hạ',
  賀: 'Hạ', 赖: 'Lại', 賴: 'Lại', 龚: 'Cung', 龔: 'Cung', 文: 'Văn', 子: 'Tử',
  专: 'Chuyên', 專: 'Chuyên', 进: 'Tiến', 進: 'Tiến', 如: 'Như', 弟: 'Đệ', 阿: 'A',
  惠: 'Huệ', 协: 'Hiệp', 協: 'Hiệp', 海: 'Hải', 辉: 'Huy', 輝: 'Huy', 世: 'Thế',
  英: 'Anh', 西: 'Tây', 膾: 'Khoái'
}

function cleanReading(r) {
  let s = String(r || '').trim()
  s = s.split('/')[0].split('(')[0].trim()
  s = s.replace(/[^A-Za-zÀ-ỹĐđ'\-\s]/g, '').trim()
  if (!s) return ''
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const map = {}
for (const line of t.split(/\r?\n/)) {
  const parts = line.split(',')
  if (parts.length < 2) continue
  const ch = parts[0].replace(/^\uFEFF/, '')
  if ([...ch].length !== 1) continue
  const reading = cleanReading(parts[1])
  if (!reading) continue
  if (!map[ch]) map[ch] = reading
}
Object.assign(map, prefer)
const out = `export const HAN_VIET_CHAR = ${JSON.stringify(map)}\n`
fs.writeFileSync(outPath, out)
console.log('chars', Object.keys(map).length, 'bytes', out.length)
