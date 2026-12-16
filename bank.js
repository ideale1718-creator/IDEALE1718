// 은행 앱의 거래내역 표를 읽어
//   유형 1: 거래일시·구분·거래금액·거래 후 잔액·거래구분·내용·메모
//   유형 2: 거래 일시·적요·거래 유형·거래 기관·계좌번호·거래 금액·거래 후 잔액·메모
//   폰 화면: '12월 16일 수요일' 아래에 이름·금액, 시각·메모·잔액이 두 줄로 놓인 은행 앱 캡처
// 회비, 기타 입금, 출금으로 나눈다. 다른 형식은 manager.html의 기존 방식이 처리한다.
// calc.js처럼 전역 appState를 읽는다.

// 작은 글씨의 '금액', '잔액'은 '금맥', '잔맥'으로도 읽힌다.
const STATEMENT_TITLES = {
    date: /거래일[시자]?/, direction: /구분/, amount: /거래금.?/, balance: /(?:거래후)?잔액|거래후.{0,2}/,
    kind: /거래구분|거래유형/, content: /내용|적요/, memo: /메모/, bank: /거래기관/, account: /계좌번호/
};
const STATEMENT_ORDER = Object.keys(STATEMENT_TITLES);
const STATEMENT_DATE = /(20\d{2})\s*[.,\-/년]\s*(\d{1,2})\s*[.,\-/월]\s*(\d{1,2})(?!\d)\s*[.일]?/;
const STATEMENT_TIME = /\d{1,2}\s*[:;]\s*\d{2}(?:\s*[:;]\s*\d{2})?/;

const squeeze = text => String(text || '').replace(/\s+/g, '');

// 판독기가 '홍 길 동'처럼 한 글자씩 띄운 말을 붙인다.
function joinLetters(text) {
    const single = word => /^[가-힣]$/.test(word);
    return text.split(' ').reduce((out, word, i, words) => out + (i && !(single(word) && single(words[i - 1])) ? ' ' : '') + word, '');
}

function statementDate(text) {
    const m = STATEMENT_DATE.exec(text);
    if (!m || m[2] < 1 || m[2] > 12 || m[3] < 1 || m[3] > 31) return '';
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function statementDirection(text) {
    const m = /[입출]\s*금/.exec(text);
    return m ? (m[0][0] === '입' ? 'IN' : 'OUT') : '';
}

// '- 50,000원' → { value: 50000, minus: true }
function statementNumbers(text) {
    const joined = String(text).replace(/(\d)\s*[.,]\s*(?=\d{3}(?!\d))/g, '$1');
    return [...joined.matchAll(/([-–—−~]\s*)?[₩￦\\]?\s*(\d+)/g)].map(m => ({ value: Number(m[2]), minus: !!m[1] }));
}

function makeStatementRow({ date, directionText, amount, balance, kind = '', content = '', memo = '' }) {
    return {
        date,
        direction: statementDirection(directionText) || (amount && amount.minus ? 'OUT' : '') || statementDirection(kind),
        amount: amount ? amount.value : 0,
        balance: balance ? balance.value : null,
        kind: kind.trim(), content: content.trim(), memo: memo.trim()
    };
}

// ------------------------------------------------------------------ 붙여넣은 글

// 반환: { rows, unread: [읽지 못한 줄] }. 거래내역 표가 아니면 null
function readStatementText(text) {
    const rows = [];
    const unread = [];
    let order = null; // 제목 줄을 만나면 그 순서를 따른다
    String(text || '').split(/\r?\n/).filter(line => line.trim()).forEach(line => {
        const cells = line.split('\t').map(cell => cell.trim());
        const titles = cells.map(squeeze);
        if (titles.includes('거래금액') && (titles.includes('내용') || titles.includes('적요'))) {
            order = titles.map(title => STATEMENT_ORDER.find(key => STATEMENT_TITLES[key].exec(title)?.[0] === title));
            return;
        }
        const cell = key => cells[(order || STATEMENT_ORDER).indexOf(key)] || '';
        const direction = statementDirection(cell('direction'));
        if (cells.length >= 5 && cell('amount') && (direction || (order && statementDate(cell('date'))))) {
            rows.push(makeStatementRow({
                date: statementDate(cell('date')), directionText: cell('direction'),
                amount: statementNumbers(cell('amount'))[0], balance: statementNumbers(cell('balance'))[0],
                kind: cell('kind'), content: cell('content'), memo: cell('memo')
            }));
            return;
        }
        // 날짜 [시각] 입금|출금 금액 잔액 거래구분 내용
        const m = new RegExp(`^\\D{0,3}${STATEMENT_DATE.source}\\s*(?:${STATEMENT_TIME.source})?\\s*([입출]\\s*금)\\s+([-–—−~+]?\\s*[\\d,.]+)\\s*원?\\s+([\\d,.]+)\\s*원?\\s*(.*)$`).exec(line.replace(/\t/g, '  ').trim());
        if (!m) {
            unread.push(line.trim());
            return;
        }
        let rest = m[7].split(/\s{2,}/).filter(Boolean);
        if (rest.length === 1) {
            const [first, ...others] = rest[0].split(' ');
            rest = others.length ? [first, others.join(' ')] : ['', first];
        }
        rows.push(makeStatementRow({
            date: statementDate(line), directionText: m[4], amount: statementNumbers(m[5])[0], balance: statementNumbers(m[6])[0],
            kind: rest[0], content: rest[1], memo: rest.slice(2).join(' ')
        }));
    });
    return rows.length ? { rows: checkBalances(rows), unread } : null;
}

// 판독 결과를 사람이 고쳐 다시 분석할 수 있는 글로 바꾼다. readStatementText가 그대로 읽는다.
function statementToText({ rows, unread }) {
    const lines = rows.map(row => [
        row.date, { IN: '입금', OUT: '출금' }[row.direction] || '', row.amount, row.balance ?? '', row.kind, row.content, row.memo
    ].join('\t'));
    return ['거래일시\t구분\t거래금액\t거래 후 잔액\t거래구분\t내용\t메모', ...lines, ...unread].join('\n');
}

// ------------------------------------------------------------------ 사진

// 판독한 글자를 같은 높이끼리 줄로 묶는다. height: 글자 높이의 가운데 값
function statementBands(ocrData) {
    const words = ((ocrData && ocrData.words) || []).filter(w => w && w.bbox && String(w.text || '').trim()).map(w => ({
        text: String(w.text).trim(), x0: w.bbox.x0, x1: w.bbox.x1, x: (w.bbox.x0 + w.bbox.x1) / 2,
        y: (w.bbox.y0 + w.bbox.y1) / 2, height: w.bbox.y1 - w.bbox.y0, confidence: w.confidence
    }));
    if (!words.length) return { bands: [], height: 0 };
    const height = words.map(w => w.height).sort((a, b) => a - b)[Math.floor(words.length / 2)];
    const bands = [];
    [...words].sort((a, b) => a.y - b.y).forEach(word => {
        const band = bands[bands.length - 1];
        if (band && word.y - band.y <= height * 0.6) {
            band.words.push(word);
            band.y = band.words.reduce((sum, w) => sum + w.y, 0) / band.words.length;
        } else bands.push({ y: word.y, words: [word] });
    });
    bands.forEach(band => {
        band.words.sort((a, b) => a.x0 - b.x0);
        band.text = band.words.map(w => w.text).join(' ');
    });
    return { bands, height };
}

// 글자 위치로 제목 줄의 열 위치를 찾고, 각 거래의 글자를 열에 나눠 담는다. 제목 줄이 없으면 null
function readStatementPhoto(ocrData) {
    const { bands, height } = statementBands(ocrData);
    let columns = null;
    const headerIndex = bands.findIndex(band => (columns = findStatementColumns(band.words)));
    if (headerIndex < 0) return null;
    const body = bands.slice(headerIndex + 1);
    const textStart = columns.kind || columns.content;
    if (textStart.x < (columns.balance || columns.amount).x) return null; // 유형 2는 readStatementTable만 읽는다
    const boundary = ((columns.balance || columns.amount).x1 + textStart.x0) / 2;

    // 거래마다 날짜가 있는 줄을 기준으로 삼는다. 날짜를 못 읽었어도 구분과 금액이 있으면 거래로 본다.
    const dated = body.filter(band => statementDate(band.text));
    const anchors = body.filter(band => dated.includes(band) || (
        statementDirection(band.text) && statementNumbers(band.text).some(n => n.value >= 100) &&
        dated.every(other => Math.abs(other.y - band.y) > height * 1.5)
    ));
    const unread = [];
    const rowBands = anchors.map(() => []);
    body.forEach(band => {
        let nearest = -1;
        anchors.forEach((anchor, i) => {
            if (nearest < 0 || Math.abs(anchor.y - band.y) < Math.abs(anchors[nearest].y - band.y)) nearest = i;
        });
        if (nearest >= 0 && Math.abs(anchors[nearest].y - band.y) <= height * 2.2) rowBands[nearest].push(band);
        else unread.push(band.text);
    });

    const rows = rowBands.map(group => {
        const left = group.flatMap(band => band.words.filter(w => w.x < boundary));
        const leftText = left.map(w => w.text).join(' ');
        const numbers = statementNumbers(leftText.replace(STATEMENT_DATE, ' ').replace(STATEMENT_TIME, ' ')).filter(n => n.value > 0);
        let [amount, balance] = numbers.slice(-2);
        if (numbers.length === 1 && columns.amount && columns.balance) {
            const at = left.filter(w => /\d{3}/.test(w.text)).pop();
            if (at && Math.abs(at.x - columns.balance.x) < Math.abs(at.x - columns.amount.x)) [amount, balance] = [null, amount];
        }
        const cells = { kind: [], content: [], memo: [] };
        group.forEach(band => {
            // 띄어 쓴 내용이 옆 열로 나뉘지 않게 가까운 글자끼리 먼저 묶는다.
            const phrases = [];
            band.words.filter(w => w.x >= boundary).forEach(word => {
                const last = phrases[phrases.length - 1];
                if (last && word.x0 - last.x1 < height * 0.9) {
                    last.text += (word.x0 - last.x1 < height * 0.28 ? '' : ' ') + word.text;
                    last.x1 = word.x1;
                } else phrases.push({ text: word.text, x0: word.x0, x1: word.x1 });
            });
            phrases.forEach(phrase => {
                const distance = key => Math.min(Math.abs(phrase.x0 - columns[key].x0), Math.abs((phrase.x0 + phrase.x1) / 2 - columns[key].x));
                const key = Object.keys(cells).filter(name => columns[name]).sort((a, b) => distance(a) - distance(b))[0];
                cells[key].push(phrase.text);
            });
        });
        return makeStatementRow({
            date: statementDate(leftText), directionText: leftText, amount, balance,
            kind: joinLetters(cells.kind.join(' ')), content: joinLetters(cells.content.join(' ')), memo: joinLetters(cells.memo.join(' '))
        });
    });
    return rows.length ? { rows: checkBalances(rows), unread } : null;
}

function findStatementColumns(words) {
    // 판독기가 '거래 일 시'처럼 나눠 읽어도 찾도록 글자마다 위치를 매긴다.
    const chars = words.flatMap(w => {
        const letters = [...squeeze(w.text)];
        const width = (w.x1 - w.x0) / letters.length;
        return letters.map((char, i) => ({ char, x0: w.x0 + width * i, x1: w.x0 + width * (i + 1) }));
    });
    const text = chars.map(c => c.char).join('');
    const columns = {};
    STATEMENT_ORDER.forEach(key => {
        const m = STATEMENT_TITLES[key].exec(key === 'direction' ? text.replace('거래구분', '    ') : text);
        if (!m) return;
        const x0 = chars[m.index].x0;
        const x1 = chars[m.index + m[0].length - 1].x1;
        columns[key] = { x0, x1, x: (x0 + x1) / 2 };
    });
    return columns.content && (columns.amount || columns.balance) && Object.keys(columns).length >= 4 ? columns : null;
}

// ------------------------------------------------------------------ 표 화면 캡처 (칸마다 판독)

// 화면 캡처를 흰 바탕에 검은 글자로 정리한다. 엑셀의 초록 삼각형, 눈금선, 검은 제목 줄을 없앤다.
// 반환: 화소마다 0(글자)~255(바탕)
function cleanStatementPixels(rgba, width, height) {
    const out = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y++) {
        const line = out.subarray(y * width, (y + 1) * width);
        const counts = new Uint32Array(256);
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
            line[x] = g - Math.max(r, b) > 20 ? 255 : 0.299 * r + 0.587 * g + 0.114 * b;
            counts[line[x]]++;
        }
        let base = 0; // 줄의 가운데 밝기 = 바탕색
        for (let seen = counts[0]; seen <= width / 2; seen += counts[base]) base++;
        if (base < 128) {
            let from = 0;
            let to = width - 1;
            while (line[from] > 128) from++;
            while (line[to] > 128) to--;
            for (let x = 0; x < width; x++) line[x] = x < from || x > to ? 255 : 255 - line[x];
            base = 255 - base;
        }
        for (let x = 0; x < width; x++) line[x] = (line[x] * 255 / base - 30) * 255 / 190; // 옅은 선은 바탕이 된다
    }
    for (let x = 0; x < width; x++) {
        let dark = 0;
        for (let y = 0; y < height; y++) if (out[y * width + x] < 200) dark++;
        if (dark > height * 0.7) for (let y = 0; y < height; y++) out[y * width + x] = 255;
    }
    return out;
}

// 조건이 이어지는 구간 [시작, 끝)의 목록. gap보다 좁은 틈은 이어 붙인다.
function findRuns(length, test, gap = 1) {
    const runs = [];
    for (let i = 0; i < length; i++) {
        if (!test(i)) continue;
        const last = runs[runs.length - 1];
        if (last && i - last[1] < gap) last[1] = i + 1;
        else runs.push([i, i + 1]);
    }
    return runs;
}

function statementInk(pixels, width, dark = 130) {
    return (x0, x1, y0, y1) => {
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (pixels[y * width + x] < dark) return true;
        return false;
    };
}

// 제목 사이에서 글자가 없는 가장 넓은 틈을 열의 경계로 삼는다. 반환: { 열: [x0, x1] }. 틈이 없으면 null
function statementColumnEdges(ink, width, columns, top, bottom) {
    const keys = Object.keys(columns).sort((a, b) => columns[a].x - columns[b].x);
    const edges = [0];
    for (let i = 1; i < keys.length; i++) {
        const from = Math.round(columns[keys[i - 1]].x);
        const blanks = findRuns(Math.round(columns[keys[i]].x) - from, x => !ink(from + x, from + x + 1, top, bottom));
        const [a, b] = blanks.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0] || [0, 0];
        if (b - a < 3) return null;
        edges.push(from + ((a + b) >> 1));
    }
    return Object.fromEntries(keys.map((key, i) => [key, [edges[i], edges[i + 1] ?? width]]));
}

// 여러 번 읽은 글 가운데 가장 많이 나온 것. 표가 같으면 회원 이름, 그다음 확신도가 높은 것. sure: 두 번 이상 같았는지
// '성준향'이 많아도 한 번이라도 회원 '성춘향'으로 읽혔으면 회원을 쓰되, 확인을 받도록 sure는 false로 둔다.
function voteStatementText(tries) {
    const groups = new Map();
    tries.filter(t => t.text).forEach(t => {
        const key = squeeze(t.text);
        const group = groups.get(key) || { text: t.text, votes: 0, confidence: 0, member: findStatementMembers(key).length > 0 };
        group.votes++;
        group.confidence = Math.max(group.confidence, t.confidence);
        groups.set(key, group);
    });
    const [best, ...others] = [...groups.values()].sort((a, b) => b.votes - a.votes || b.member - a.member || b.confidence - a.confidence);
    const similar = best && !best.member ? findSimilarMembers(best.text) : [];
    const member = others.find(other => findStatementMembers(other.text).some(m => similar.includes(m)));
    if (member) return { text: member.text, sure: false };
    return best ? { text: best.text, sure: best.votes > 1 && best.confidence >= 60 } : { text: '', sure: true };
}

const glyphWidth = char => (/[가-힣]/.test(char) ? 1 : 0.55);
const textWidth = text => [...text].reduce((sum, char) => sum + glyphWidth(char), 0) - 0.12; // 양 끝의 여백은 사진에 없다

// 판독기의 띄어쓰기는 '일 반 입금'처럼 틀리므로 사진에서 잰 폭으로 정한다.
// runs: 글자가 있는 가로 구간, unit: 한글 한 글자의 폭. 글자 폭의 3분의 1이 넘는 틈이 띄어쓰기다.
function spaceText(text, runs, unit) {
    if (!text || !runs.length) return text;
    const start = runs[0][0];
    const gaps = runs.slice(1).map((run, i) => ({ size: run[0] - runs[i][1], x: (run[0] + runs[i][1]) / 2 - start })).filter(gap => gap.size >= unit * 0.34);
    const step = (runs[runs.length - 1][1] - start) / (textWidth(text) + gaps.length * 0.33); // 이 칸의 실제 글자 폭
    let out = '';
    let x = -0.06 * step; // 다음 글자의 왼쪽 끝
    [...text].forEach(char => {
        if (out && gaps.length && x + step * 0.5 > gaps[0].x) {
            out += ' ';
            x += step * 0.33;
            gaps.shift();
        }
        out += char;
        x += step * glyphWidth(char);
    });
    return out;
}

// '2025.04.1 1 17:43'처럼 띄어 읽어도 두 자리 월·일을 온전히 읽는다.
function tableDate(text) {
    const m = /(20\d{2})[.,\-/]?(\d{2})[.,\-/]?(\d{2})/.exec(squeeze(text));
    return statementDate(m ? m.slice(1).join('-') : text);
}

// 잔액 검산이 틀린 줄의 금액과 잔액을 다른 판독값으로 바꿔 본다. 검산이 더 맞을 때만 받아들인다.
// readings[i] = { amount: [...], balance: [...] }
function repairStatementNumbers(rows, readings) {
    const wrong = list => checkBalances(list.map(row => ({ ...row }))).filter(row => row.note).length;
    let count = wrong(rows);
    rows.forEach((row, i) => ['balance', 'amount'].forEach(key => readings[i][key].forEach(value => {
        if (!count || !value || value === rows[i][key]) return;
        const next = rows.map((other, k) => (k === i ? { ...other, [key]: value } : other));
        const left = wrong(next);
        if (left >= count) return;
        rows[i][key] = value;
        count = left;
    })));
    // 8과 9처럼 여러 줄의 잔액을 이어서 잘못 읽은 경우: 두 잔액의 차이가 사이 금액의 합과 같으면 그 사이 잔액을 계산값으로 바꾼다.
    const line = newestFirst(rows) ? [...rows].reverse() : rows;
    const signed = row => (row.direction === 'OUT' ? -row.amount : row.amount);
    for (let from = 0; from < line.length && count; from++) {
        let sum = line[from].balance;
        for (let to = from + 1; to < line.length && line[from].balance !== null; to++) {
            sum += signed(line[to]);
            if (sum !== line[to].balance) continue;
            for (let k = to - 1; k > from; k--) line[k].balance = line[k + 1].balance - signed(line[k + 1]);
            from = to - 1;
            break;
        }
    }
    return wrong(rows);
}

// 표를 줄과 칸으로 나눈 뒤 여러 번 판독한다.
// 반듯한 표로 볼 수 없으면 null이고, 그때는 사진 전체를 한 번에 읽는 방식(readStatementPhoto)을 쓴다.
async function readStatementTable(image, onProgress = () => {}) {
    const canvas = document.createElement('canvas');
    const width = canvas.width = image.naturalWidth;
    const height = canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0);
    const shot = ctx.getImageData(0, 0, width, height);
    const pixels = cleanStatementPixels(shot.data, width, height);
    pixels.forEach((v, i) => { shot.data[i * 4] = shot.data[i * 4 + 1] = shot.data[i * 4 + 2] = v; });
    ctx.putImageData(shot, 0, 0);

    const ink = statementInk(pixels, width);
    const faint = statementInk(pixels, width, 215); // '비'의 옅은 마지막 획까지 본다. 칸을 잘라낼 때 쓴다
    const bands = findRuns(height, y => ink(0, width, y, y + 1), 2).filter(([a, b]) => b - a >= 6);
    if (bands.length < 2) return null;
    const lineHeight = bands.map(([a, b]) => b - a).sort((a, b) => a - b)[bands.length >> 1];

    const MARGIN = 40;
    const workers = {};
    // 칸을 넉넉한 간격으로 다시 늘어놓아 한 번에 판독한다. 반환: 칸마다 [{ text, confidence, x0, x1 }]
    const read = async (lang, boxes, { size, bold = 1 }, allowed = '') => {
        if (!boxes.length) return [];
        const scale = size / lineHeight;
        const pitch = size * 2;
        const sheet = document.createElement('canvas');
        sheet.width = Math.ceil(Math.max(...boxes.map(b => b.x1 - b.x0)) * scale) + MARGIN * 2;
        sheet.height = pitch * boxes.length + 20;
        const pen = sheet.getContext('2d');
        pen.fillStyle = '#fff';
        pen.fillRect(0, 0, sheet.width, sheet.height);
        pen.imageSmoothingQuality = 'high';
        pen.globalCompositeOperation = 'multiply'; // 겹쳐 그릴수록 획이 굵어진다
        boxes.forEach((b, i) => {
            const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
            for (let n = 0; n < bold; n++) pen.drawImage(canvas, b.x0, b.y0, w, h, MARGIN, 10 + pitch * i + (pitch - h * scale) / 2, w * scale, h * scale);
        });
        workers[lang] = workers[lang] || await Tesseract.createWorker(lang);
        await workers[lang].setParameters({ tessedit_char_whitelist: allowed, tessedit_pageseg_mode: boxes.length > 1 ? '6' : '7' });
        const { data } = await workers[lang].recognize(sheet);
        const lines = boxes.map(() => []);
        data.words.forEach(({ text, confidence, bbox }) => {
            const i = Math.max(0, Math.min(boxes.length - 1, Math.floor(((bbox.y0 + bbox.y1) / 2 - 10) / pitch)));
            lines[i].push({ text, confidence, x0: (bbox.x0 - MARGIN) / scale + boxes[i].x0, x1: (bbox.x1 - MARGIN) / scale + boxes[i].x0 });
        });
        return lines;
    };
    const join = parts => ({ text: parts.map(p => squeeze(p.text)).join(''), confidence: parts.reduce((sum, p) => sum + p.confidence, 0) / (parts.length || 1) });

    try {
        // 1. 제목 줄. 조건을 바꿔 읽어 열을 가장 많이 찾은 것을 쓴다.
        const top = bands.slice(0, 12).map(([y0, y1]) => ({ x0: 0, x1: width, y0: Math.max(0, y0 - 1), y1: Math.min(height, y1 + 1) }));
        let columns = {};
        let header = -1;
        for (const style of [{ size: 36 }, { size: 28, bold: 2 }, { size: 44, bold: 2 }]) {
            (await read('kor', top, style)).forEach((words, i) => {
                const found = findStatementColumns(words);
                if (found && Object.keys(found).length > Object.keys(columns).length) [columns, header] = [found, i];
            });
            if (Object.keys(columns).length >= (columns.bank || columns.account ? 8 : 7)) break;
        }
        onProgress(20);
        const body = bands.slice(header + 1);
        if (!columns.date || !columns.amount || !body.length) return null;
        const edges = statementColumnEdges(ink, width, columns, body[0][0], body[body.length - 1][1]);
        if (!edges) return null;

        // 2. 금액이 있는 줄이 거래이고, 나머지 줄은 가까운 거래에 이어진 것으로 본다.
        const anchors = body.filter(([y0, y1]) => ink(...edges.amount, y0, y1));
        if (!anchors.length) return null;
        const groups = anchors.map(() => []);
        body.forEach(band => {
            const distance = other => Math.abs(other[0] + other[1] - band[0] - band[1]) / 2;
            const nearest = anchors.reduce((best, other, i) => (distance(other) < distance(anchors[best]) ? i : best), 0);
            if (distance(anchors[nearest]) <= lineHeight * 2.2) groups[nearest].push(band);
        });
        const cellBoxes = ([x0, x1]) => groups.flatMap((group, row) => group.flatMap(([y0, y1]) =>
            findRuns(y1 - y0, y => ink(x0, x1, y0 + y, y0 + y + 1), Math.max(2, lineHeight * 0.35)).map(([a, b]) => {
                const spots = findRuns(x1 - x0, x => faint(x0 + x, x0 + x + 1, y0 + a, y0 + b));
                return { row, x0: Math.max(0, x0 + spots[0][0] - 2), x1: Math.min(width, x0 + spots[spots.length - 1][1] + 2), y0: Math.max(0, y0 + a - 1), y1: Math.min(height, y0 + b + 1) };
            })));
        // 숫자 열은 한 장에 모아 여러 조건으로 읽는다. 반환: [조건][거래] = { text, confidence }
        const readColumn = async (span, styles, allowed) => {
            const boxes = cellBoxes(span);
            const tries = [];
            for (const style of styles) {
                const lines = await read('eng', boxes, style, allowed);
                tries.push(groups.map((_, row) => join(lines.filter((_, i) => boxes[i].row === row).flat())));
            }
            return tries;
        };
        // 한글 칸은 하나씩 읽는 편이 더 정확하다. 모양이 같은 칸은 한 번만 읽는다.
        const seen = new Map();
        const readCell = async box => {
            const key = [box.x1 - box.x0, ...Array.from({ length: box.y1 - box.y0 }, (_, y) => pixels.subarray((box.y0 + y) * width + box.x0, (box.y0 + y) * width + box.x1).join())].join();
            if (!seen.has(key)) {
                const tries = [];
                for (const style of [{ size: 36, bold: 3 }, { size: 56, bold: 3 }, { size: 24, bold: 2 }]) tries.push(join((await read('kor', [box], style))[0]));
                seen.set(key, tries);
            }
            return seen.get(key);
        };

        // 3. 숫자 열
        const DIGITS = [{ size: 36 }, { size: 30, bold: 2 }, { size: 44 }, { size: 26, bold: 2 }];
        const readNumbers = async key => (edges[key] ? (await readColumn(edges[key], DIGITS, '0123456789,-')).map(t => t.map(c => statementNumbers(c.text).pop())) : []);
        const dates = (await readColumn(edges.date, DIGITS, '0123456789.:-/ ')).map(t => t.map(c => ({ ...c, text: tableDate(c.text) })));
        const amounts = await readNumbers('amount');
        const balances = await readNumbers('balance');
        onProgress(40);

        // 4. 글자 열. cells[열][거래] = [{ runs, text, sure }] (줄이 나뉜 칸은 여러 개)
        const texts = ['direction', 'kind', 'content', 'memo'].filter(key => edges[key]);
        const cells = {};
        for (const key of texts) {
            cells[key] = groups.map(() => []);
            const boxes = cellBoxes(edges[key]);
            for (const box of boxes) {
                cells[key][box.row].push({ ...voteStatementText(await readCell(box)), runs: findRuns(box.x1 - box.x0, x => faint(box.x0 + x, box.x0 + x + 1, box.y0, box.y1)) });
            }
            onProgress(40 + Math.round(60 * (texts.indexOf(key) + 1) / texts.length));
        }
        const units = Object.values(cells).flat(2).filter(c => /^[가-힣]{2,}$/.test(c.text)).map(c => (c.runs[c.runs.length - 1][1] - c.runs[0][0]) / textWidth(c.text)).sort((a, b) => a - b);
        const unit = units[units.length >> 2] || lineHeight;
        const cellText = (key, i) => (cells[key]?.[i] || []).map(c => spaceText(c.text, c.runs, unit)).join(' ');

        const most = values => values.filter(Boolean).sort((a, b) => values.filter(v => v && v.value === b.value).length - values.filter(v => v && v.value === a.value).length)[0];
        const fixDeposit = text => text.replace(/[임일]금$/, '입금').replace(/[줄충]금$/, '출금'); // 작은 글씨
        const doubts = [];
        const rows = groups.map((_, i) => {
            const read = dates.map(t => t[i]);
            const unsure = key => (cells[key]?.[i] || []).some(c => !c.sure);
            doubts.push([new Set(read.map(d => d.text).filter(Boolean)).size > 1 && '날짜', unsure('content') && '내용', unsure('memo') && '메모'].filter(Boolean));
            return makeStatementRow({
                date: voteStatementText(read).text, directionText: fixDeposit(cellText('direction', i)),
                amount: most(amounts.map(t => t[i])), balance: most(balances.map(t => t[i])),
                kind: fixDeposit(cellText('kind', i)), content: cellText('content', i), memo: cellText('memo', i)
            });
        });
        if (rows.filter(row => row.date).length < rows.length / 2) return null;
        const values = (list, i) => [...new Set(list.map(t => t[i]?.value))];
        repairStatementNumbers(rows, rows.map((_, i) => ({ amount: values(amounts, i), balance: values(balances, i) })));
        checkBalances(rows);
        const [before, after] = newestFirst(rows) ? [1, -1] : [-1, 1];
        rows.forEach((row, i) => {
            const outOfOrder = row.date && (rows[i + before]?.date > row.date || (rows[i + after]?.date && rows[i + after].date < row.date));
            if (outOfOrder && !doubts[i].includes('날짜')) doubts[i].unshift('날짜');
            if (doubts[i].length) row.note = [row.note, `${doubts[i].join('·')}을(를) 정확히 읽지 못했을 수 있습니다`].filter(Boolean).join('. ');
        });
        onProgress(100);
        return { rows, unread: [] };
    } finally {
        Object.values(workers).forEach(worker => worker.terminate());
    }
}

// ------------------------------------------------------------------ 폰 화면 캡처

// '12월 16일 수요일' → { date, confidence }. 날짜 제목이 아니면 null, 제목인데 날짜를 못 읽었으면 date가 ''
// 연도가 없으면 today를 넘지 않는 가장 최근 연도로 본다. 요일이 달력과 다르면 확신도를 낮춘다.
function phoneDate(text, today) {
    const m = /^(?:(20\d{2})년)?(\d{1,2})월(\d{1,2})일(?:\(?([일월화수목금토])(?:요일)?\)?)?$/.exec(squeeze(text));
    if (!m) return /^.{0,12}요일$/.test(squeeze(text)) ? { date: '', confidence: 0 } : null;
    const of = year => statementDate(`${year}-${m[2]}-${m[3]}`);
    const year = Number(today.slice(0, 4));
    const date = m[1] ? of(m[1]) : of(year) > today ? of(year - 1) : of(year);
    const wrongDay = m[4] && '일월화수목금토'[new Date(date).getUTCDay()] !== m[4];
    return { date, confidence: wrongDay ? 0 : 90 };
}

// '-260,000원', '3427445원', '3.427445' → 숫자. 끝의 '원'을 8로 읽은 '30,0008'도 30000으로 본다.
function phoneNumber(text) {
    const t = squeeze(text).replace(/^\D+/, '');
    const m = /^\d{1,3}(?:[.,]{0,2}\d{3})*(?=\D*$)/.exec(t) || /^\d{1,3}(?:[.,]{1,2}\d{3})+/.exec(t);
    return m ? Number(m[0].replace(/\D/g, '')) : 0;
}

// 판독 한 번의 결과에서 거래를 찾는다. 반환: [{ y, date, sign, amount, balance, content, memo }]
function findPhoneRows(ocrData, width, today) {
    const { bands, height } = statementBands(ocrData);
    bands.forEach(band => { band.heading = phoneDate(band.text, today); });
    const first = bands.findIndex(band => band.heading);
    if (first < 0) return [];
    // 시각의 왼쪽 끝이 이름의 왼쪽 끝이다. 그보다 왼쪽은 아이콘이다.
    const TIME = /^\D{0,2}\d{1,2}[.:;/]{1,2}\d{2}/;
    const lefts = bands.slice(first).flatMap(band => band.words.filter(w => w.x < width / 2 && TIME.test(w.text)).map(w => w.x0)).sort((a, b) => a - b);
    if (!lefts.length) return [];
    const left = lefts[lefts.length >> 1] - height * 0.5;
    const lines = bands.map(band => ({ ...band, words: band.heading ? band.words : band.words.filter(w => w.x0 >= left) })).filter(band => band.words.length);

    const phrase = words => ({
        text: joinLetters(words.map((w, i) => (i && w.x0 - words[i - 1].x1 >= height * 0.28 ? ' ' : '') + w.text).join('')),
        confidence: words.reduce((sum, w) => sum + (w.confidence ?? 90), 0) / (words.length || 1)
    });
    // 가장 넓은 틈의 왼쪽이 이름·메모, 오른쪽이 금액·잔액이다.
    const split = ({ words }) => {
        const gap = i => words[i].x0 - (i ? words[i - 1].x1 : left);
        const at = words.reduce((best, _, i) => (gap(i) > gap(best) ? i : best), 0);
        const right = words.slice(at);
        const number = right[right.length - 1].x1 > width * 0.75 && right[0].x0 > width * 0.4 ? phoneNumber(phrase(right).text) : 0;
        return { left: phrase(words.slice(0, at)), right: phrase(right).text, number };
    };
    const rows = [];
    let heading = { date: '', confidence: 0 };
    lines.forEach((line, i) => {
        if (line.heading) heading = line.heading;
        const below = lines[i + 1];
        if (line.heading || !below || below.heading || below.y - line.y > height * 4) return;
        const [top, bottom] = [split(line), split(below)];
        if (!top.number || !bottom.number || !TIME.test(bottom.left.text)) return;
        const memo = bottom.left.text.replace(TIME, '').replace(/^\s*[|｜ㅣ!Il\]\[]+/, '').trim();
        rows.push({
            y: line.y, date: { text: heading.date, confidence: heading.confidence },
            sign: /^\s*\+/.test(top.right) ? '입금' : /^\s*[-–—−~]/.test(top.right) ? '출금' : '',
            amount: top.number, balance: bottom.number, content: top.left, memo: { ...bottom.left, text: memo }
        });
    });
    return rows;
}

// 여러 번 판독한 결과를 같은 높이의 거래끼리 모아 다수결로 정하고 잔액으로 검산한다. 거래가 없으면 null
function mergePhoneRows(tries, spacing) {
    const groups = [];
    tries.flat().sort((a, b) => a.y - b.y).forEach(row => {
        const group = groups[groups.length - 1];
        if (group && row.y - group[0].y < spacing) group.push(row);
        else groups.push([row]);
    });
    if (!groups.length) return null;
    const votes = (list, value) => list.filter(v => v === value).length;
    const most = list => [...list].sort((a, b) => votes(list, b) - votes(list, a))[0];
    const doubts = [];
    const rows = groups.map(group => {
        const list = key => group.map(row => row[key]);
        const [date, content, memo] = ['date', 'content', 'memo'].map(key => voteStatementText(list(key)));
        const amount = most(list('amount'));
        doubts.push([
            !date.sure && '날짜', votes(list('amount'), amount) < 2 && '금액', !(content.text && content.sure) && '이름',
            !(memo.sure && votes(list('memo').map(m => !m.text), !memo.text) > 1) && '메모'
        ].filter(Boolean));
        return makeStatementRow({
            date: date.text, directionText: most(list('sign').filter(Boolean)) || '', amount: { value: amount },
            balance: { value: most(list('balance')) },
            content: /^[가-힣]{2,4}$/.test(squeeze(content.text)) ? squeeze(content.text) : content.text, // '김 소 진'
            memo: memo.text
        });
    });
    repairStatementNumbers(rows, groups.map(group => ({ amount: group.map(r => r.amount), balance: group.map(r => r.balance) })));
    checkBalances(rows).forEach((row, i) => {
        if (doubts[i].length) row.note = [row.note, `${doubts[i].join('·')}을(를) 정확히 읽지 못했을 수 있습니다`].filter(Boolean).join('. ');
    });
    return { rows, unread: [] };
}

async function readStatementPhone(image, today, onProgress = () => {}) {
    const [width, height] = [image.naturalWidth, image.naturalHeight];
    const worker = await Tesseract.createWorker('kor+eng');
    try {
        const tries = [];
        for (const target of [930, 1860, 1300]) { // 크기를 바꿔 읽으면 틀리는 글자가 달라진다
            const scale = Math.min(target / width, 16000 / height); // 브라우저가 그릴 수 있는 높이 한계
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            const { data } = await worker.recognize(canvas);
            const words = data.words.map(w => ({ ...w, bbox: Object.fromEntries(Object.entries(w.bbox).map(([key, v]) => [key, v / scale])) }));
            tries.push(findPhoneRows({ words }, width, today));
            if (!tries.flat().length) return null; // 폰 화면이 아니다
            onProgress(Math.round(tries.length * 100 / 3));
        }
        return mergePhoneRows(tries, width * 0.05);
    } finally {
        worker.terminate();
    }
}

// ------------------------------------------------------------------ 검산과 분류

// step: 바로 앞 거래가 있는 쪽. 과거순 -1, 최신순 1
function balanceChanges(rows, step) {
    return rows.map((row, i) => {
        const before = rows[i + step];
        return before && row.balance !== null && before.balance !== null ? row.balance - before.balance : null;
    });
}

function newestFirst(rows) {
    const matches = step => balanceChanges(rows, step).filter((change, i) => change !== null && Math.abs(change) === rows[i].amount).length;
    return matches(1) > matches(-1) || (matches(1) === matches(-1) && rows[0].date > rows[rows.length - 1].date);
}

// 앞뒤 잔액의 차이로 빈 금액과 구분을 채우고, 맞지 않으면 note를 남긴다. 최신순·과거순 모두 받는다.
function checkBalances(rows) {
    const delta = balanceChanges(rows, newestFirst(rows) ? 1 : -1);
    rows.forEach((row, i) => {
        const change = delta[i];
        row.note = '';
        if (change) {
            if (!row.amount) row.amount = Math.abs(change);
            if (!row.direction) row.direction = change > 0 ? 'IN' : 'OUT';
            if (change !== (row.direction === 'IN' ? row.amount : -row.amount)) {
                row.note = `잔액은 ${Math.abs(change).toLocaleString('ko-KR')}원 ${change > 0 ? '늘어' : '줄어'} 금액·구분과 맞지 않습니다. 사진과 비교해 주세요`;
            }
        }
        if (!row.direction) row.note = '입금인지 출금인지 읽지 못했습니다';
    });
    return rows;
}

// 내용에 이름이나 입금자 별칭이 들어 있는 회원
function findStatementMembers(content) {
    const text = squeeze(content);
    return appState.members.filter(m => [m.name, ...(m.aliases || '').split(',')].map(squeeze).some(name => name && text.includes(name)));
}

// 한 글자만 다르거나 빠지게 읽힌 회원
function findSimilarMembers(content) {
    const text = squeeze(content);
    return appState.members.filter(m => m.name.length >= 3 && (
        [...text].some((_, start) => {
            const part = text.slice(start, start + m.name.length);
            return part.length === m.name.length && [...part].filter((char, i) => char !== m.name[i]).length === 1;
        }) || [...m.name].some((_, i) => text === m.name.slice(0, i) + m.name.slice(i + 1))
    ));
}

// 이자나 캐시백이 아닌 입금에서 내용이 사람 이름처럼 보이는지. '홍길동(3월회비)'도 이름으로 본다.
function looksLikePerson(row) {
    return !/이자|캐시백|프로모션/.test(squeeze(row.kind + row.content)) && /^[가-힣]{2,4}$/.test(squeeze(row.content).replace(/\(.*$/, ''));
}

// 거래 한 줄 → 확인 화면의 항목. entry: FEE 회원 회비 | INCOME 기타 입금 | EXPENSE 출금
function statementItem(row, { incomeCategories, expenseCategories }) {
    const exact = row.direction === 'IN' ? findStatementMembers(row.content) : [];
    const similar = row.direction === 'IN' && !exact.length ? findSimilarMembers(row.content) : [];
    const members = exact.length || similar.length !== 1 ? exact : similar; // 비슷한 회원이 한 명이면 골라 두고 확인을 받는다
    const pick = (categories, wanted) => (categories.includes(wanted) ? wanted : categories[categories.length - 1]);
    const item = {
        statement: true,
        entry: row.direction === 'OUT' ? 'EXPENSE' : members.length || (row.direction === 'IN' && looksLikePerson(row)) ? 'FEE' : 'INCOME',
        memberId: members.length === 1 ? members[0].id : '',
        memberName: members.length === 1 ? members[0].name : row.content,
        payDate: row.date,
        targetMonth: row.date.slice(0, 7),
        amount: row.amount,
        description: row.content && row.memo ? `${row.content} (${row.memo})` : row.content || row.memo || row.kind,
        incomeCategory: pick(incomeCategories, /이자/.test(squeeze(row.kind + row.content)) ? '이자수입' : '기타수입'),
        expenseCategory: pick(expenseCategories, '기타지출'),
        source: [row.content, row.kind, row.memo].filter(Boolean).join(' · '),
        note: [
            row.note,
            members.length > 1 && '이름이 맞는 회원이 여러 명입니다. 회원을 골라 주세요',
            similar.length && `통장에는 '${row.content}'(으)로 적혀 있어 회원 ${similar.map(m => `'${m.name}'`).join(', ')}와(과) 한 글자 다릅니다. ${similar.length === 1 ? '같은 사람이면 체크해 주세요' : '맞는 회원을 골라 주세요'}`
        ].filter(Boolean).join('. ')
    };
    item.checked = !item.note && !statementItemNotes(item).length;
    return item;
}

// 항목을 고칠 때마다 다시 확인하는 주의 문구
function statementItemNotes(item) {
    const notes = [];
    if (!item.payDate) notes.push('날짜를 읽지 못했습니다');
    if (!item.amount) notes.push('금액을 읽지 못했습니다');
    if (item.entry === 'FEE' && !item.memberId) {
        notes.push(appState.members.length ? '명부에서 회원을 찾지 못했습니다. 회원을 골라 주세요' : '등록된 회원이 없습니다. 회원일괄등록으로 명부를 먼저 등록해 주세요');
    }
    if (isBankItemRegistered(item)) notes.push('같은 날짜·금액이 이미 등록되어 있습니다');
    const member = item.entry === 'FEE' && getMemberById(item.memberId);
    if (member && item.payDate) {
        const month = item.payDate.slice(0, 7);
        const fee = getMonthlyFee(member, month);
        if (!fee) notes.push('회비를 내지 않는 회원입니다');
        else if (item.amount % fee && !feeSplitPlans(member, month, item.amount).some(plan => plan.key === 'ANNUAL')) notes.push(`월 회비 ${fee.toLocaleString('ko-KR')}원과 맞지 않습니다`);
    }
    return notes;
}

// 여러 달치로 나눠 저장된 입금은 같은 날 합계로 비교한다.
function isBankItemRegistered(item) {
    if (item.entry === 'INCOME' || item.entry === 'EXPENSE') {
        return appState.transactions.some(t => t.type === item.entry && t.date === item.payDate && Number(t.amount) === item.amount);
    }
    const paid = appState.payments.filter(p => p.memberId === item.memberId && p.payDate === item.payDate).map(p => Number(p.amount) || 0);
    return paid.includes(item.amount) || (paid.length > 1 && paid.reduce((a, b) => a + b, 0) === item.amount);
}
