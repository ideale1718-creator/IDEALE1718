// 회칙. 설정 rules에 줄글로 저장하고, 관리 화면의 미리보기와 회원 화면이 같은 모양으로 보여 준다.
// 줄의 앞글자로 종류를 정한다: '제1장', '제1조(제목)', '부칙'·'보칙'·'[별첨]', '1.', '-', 칸을 |로 나눈 표

const RULES_MAX = 40000; // server/Code.gs의 json 길이 제한과 같다

function parseRules(text) {
    const sections = [{ title: '', items: [] }];
    const last = list => list[list.length - 1];
    const section = title => sections.push({ title, items: [] });
    const read = line => {
        const extra = /^(補則|보칙|부칙|\[별첨\]|별첨)(?=$|[.\s(])[.\s]*(.*)$/.exec(line);
        const article = /^(제\s*\d+\s*조(?:의\s*\d+)?(?:\s*\([^)]*\)|(?=$|\s)))\s*(.*)$/.exec(line);
        if (/^제\s*\d+\s*장(?=$|\s)/.test(line) || /^[\d.\s-]+부칙/.test(line)) section(line);
        else if (extra) {
            section(extra[1]);
            if (extra[2]) read(extra[2]);
        } else if (article) last(sections).items.push({ title: article[1], lines: article[2] ? [article[2]] : [] });
        else {
            const { items } = last(sections);
            if (!items.length) items.push({ title: '', lines: [] });
            last(items).lines.push(line);
        }
    };
    String(text || '').split('\n').map(line => line.trim()).filter(Boolean).forEach(read);
    return sections.filter(s => s.title || s.items.length);
}

// query가 있으면 그 말이 든 조항만 펼쳐서 보여 준다
function rulesHtml(text, query = '') {
    const safe = value => String(value).replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
    const word = query.trim().toLowerCase();
    const cells = (line, tag) => `<tr>${line.split('|').map(cell => `<${tag}>${safe(cell.trim())}</${tag}>`).join('')}</tr>`;
    const body = lines => {
        let html = '';
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes('|')) {
                const start = i;
                while (i + 1 < lines.length && lines[i + 1].includes('|')) i++;
                html += `<div class="rules-table"><table><thead>${cells(lines[start], 'th')}</thead><tbody>${lines.slice(start + 1, i + 1).map(line => cells(line, 'td')).join('')}</tbody></table></div>`;
            } else {
                const kind = /^\d+[.)]\s/.test(lines[i]) ? 'rules-item' : /^([-·①-⑳]|[가-하A-Za-z][.)]\s)/.test(lines[i]) ? 'rules-sub' : '';
                html += `<p${kind && ` class="${kind}"`}>${safe(lines[i])}</p>`;
            }
        }
        return html;
    };
    const item = ({ title, lines }) => `<div class="rules-article">${title ? `<h3>${safe(title)}</h3>` : ''}${body(lines)}</div>`;
    const sections = parseRules(text);
    if (word) {
        return sections.map(s => {
            const found = s.items.filter(i => [s.title, i.title, ...i.lines].join(' ').toLowerCase().includes(word));
            return found.length ? `<section class="rules-section"><h2>${safe(s.title)}</h2>${found.map(item).join('')}</section>` : '';
        }).join('');
    }
    return sections.map((s, i) => (s.title
        ? `<details class="rules-section" data-key="rules${i}"><summary>${safe(s.title)}</summary>${s.items.map(item).join('')}</details>`
        : `<section class="rules-section rules-intro">${s.items.map(item).join('')}</section>`)).join('');
}

// 워드 문서(word/document.xml)에서 글과 표만 꺼낸다. 자동 번호는 글자로 들어 있지 않아 '-'로 바꾼다.
function docxToRules(xml) {
    const decode = text => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) =>
        (name ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
    const lines = [];
    let text = '';
    let row = null;
    let cell = null;
    for (const [, close, tag, attrs, empty, value] of xml.matchAll(/<(\/?)w:(tr|tc|p|t|tab|br|cr|numPr)(?=[\s/>])([^>]*?)(\/?)>([^<]*)/g)) {
        if (tag === 't' && !close) text += decode(value);
        else if (tag === 'tab' && !attrs.trim()) text += ' '; // 속성이 있으면 글자가 아니라 탭 위치 설정이다
        else if (tag === 'br' || tag === 'cr') text += cell ? ' ' : '\n';
        else if (tag === 'numPr' && !close) text += '- ';
        else if (tag === 'p' && (close || empty)) {
            if (cell) cell.push(text.trim());
            else lines.push(...text.split('\n'));
            text = '';
        } else if (tag === 'tc') {
            if (!close) cell = [];
            else if (cell) {
                row?.push(cell.filter(Boolean).join(' ').replace(/\|/g, '/'));
                cell = null;
            }
        } else if (tag === 'tr') {
            if (!close) row = [];
            else if (row) {
                while (row.length > 1 && !row[row.length - 1]) row.pop();
                lines.push(row.join(' | ').replace(/ \| ~ \| /g, ' ~ '));
                row = null;
            }
        }
    }
    const clean = lines.map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
        .filter((line, i, all) => line !== all[i - 1]); // 표지에 되풀이된 줄
    return clean.map((line, i) => (i && /^(제\s*\d+\s*[장조]|補則|보칙|부칙|\[별첨\]|[\d.\s-]+부칙)/.test(line) ? `\n${line}` : line)).join('\n');
}

if (typeof module !== 'undefined') module.exports = { parseRules, rulesHtml, docxToRules, RULES_MAX };
