// 작성한 명부 엑셀을 읽어 새 회원과 수정할 회원을 가려낸다. 저장은 manager.html이 한다.

const ROSTER_HEADERS = ['No', '성명', '구분', '상태', '입회연월', '연락처', '주소', '입금자별칭', '월회비', '누적입금총액', '비고'];
const ROSTER_STATUS = { '활동중': 'ACTIVE', '휴회': 'PAUSED', '탈퇴': 'WITHDRAWN' };

// '2026-01', '2026.1', '2026년 1월', 202601, 엑셀이 날짜로 바꾼 값 → '2026-01'. 읽을 수 없으면 ''
function rosterMonth(value) {
    let parts;
    if (typeof value === 'number' && value < 190001) {
        const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
        parts = [0, date.getUTCFullYear(), date.getUTCMonth() + 1];
    } else {
        const text = String(value).trim();
        parts = text.match(/^(\d{4})(\d{2})$/) || text.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})(?!\d)/);
    }
    if (!parts || parts[1] < 1900 || parts[1] > 2100 || parts[2] < 1 || parts[2] > 12) return '';
    return `${parts[1]}-${String(parts[2]).padStart(2, '0')}`;
}

// 엑셀이 숫자로 바꾸며 지운 맨 앞 0을 되살린다.
function rosterPhone(value) {
    if (typeof value !== 'number') return String(value).trim();
    return `0${value}`.replace(/^(01\d)(\d{3,4})(\d{4})$/, '$1-$2-$3');
}

// table: 시트의 행 배열. 빈칸은 새 회원이면 기본값, 기존 회원이면 원래 값을 뜻한다.
// 반환: { added: [회원], changed: [{ id, name, data }], errors: [문구] }
function readRoster(table, members, { defaultFee, currentYear, currentMonth }) {
    const result = { added: [], changed: [], errors: [] };
    const headerIndex = table.findIndex(row => row.some(cell => String(cell).trim() === '성명'));
    if (headerIndex < 0) {
        result.errors.push("'성명' 제목이 있는 줄을 찾지 못했습니다. [명부 엑셀]로 받은 파일에 작성해 주세요.");
        return result;
    }
    const titles = table[headerIndex].map(cell => String(cell).trim());
    const rows = [];
    table.slice(headerIndex + 1).forEach((cells, i) => {
        const row = { line: headerIndex + i + 2 };
        ROSTER_HEADERS.forEach(title => {
            const value = cells[titles.indexOf(title)] ?? '';
            row[title] = typeof value === 'string' ? value.trim() : value;
        });
        const written = ROSTER_HEADERS.some(title => !['No', '누적입금총액'].includes(title) && row[title] !== '');
        if (written && row.No !== '합계') rows.push({ ...row, name: String(row['성명']), phone: rosterPhone(row['연락처']) });
    });

    const matched = new Set();
    rows.forEach(row => {
        const fail = message => result.errors.push(`${row.line}행 ${row.name}: ${message}`);
        if (!row.name) return fail('성명이 비어 있습니다.');

        // 이름이 같으면 같은 사람으로 보고, 동명이인은 연락처로 가린다.
        const sameName = members.filter(m => m.name === row.name);
        const samePhone = sameName.filter(m => row.phone && m.phone === row.phone);
        const rowsWithName = rows.filter(other => other.name === row.name);
        let member = samePhone.length === 1 ? samePhone[0] : null;
        if (!member && sameName.length === 1 && rowsWithName.length === 1) member = sameName[0];
        if (!member && rowsWithName.length > 1 && rowsWithName.some(other => other !== row && (!row.phone || other.phone === row.phone))) {
            return fail('같은 이름이 여러 줄에 있습니다. 동명이인이면 서로 다른 연락처를 적어 주세요.');
        }
        if (!member && sameName.some(m => !rowsWithName.some(other => other.phone && other.phone === m.phone))) {
            return fail('이름이 같은 기존 회원과 구별할 수 없습니다. 기존 회원의 연락처를 화면에서 먼저 고쳐 주세요.');
        }
        if (member && matched.has(member.id)) return fail('같은 회원이 두 번 있습니다.');
        if (member) matched.add(member.id);

        const data = {};
        if (row['구분'] !== '') data.role = String(row['구분']);
        if (row.phone) data.phone = row.phone;
        if (row['주소'] !== '') data.address = String(row['주소']);
        if (row['입금자별칭'] !== '') data.aliases = String(row['입금자별칭']);
        if (row['비고'] !== '') data.note = String(row['비고']);

        if (row['입회연월'] !== '') {
            data.joinMonth = rosterMonth(row['입회연월']);
            if (!data.joinMonth) fail('입회연월을 2026-01처럼 적어 주세요.');
        } else if (!member) fail('입회연월이 비어 있습니다.');

        if (row['상태'] !== '') {
            const [, label, month] = String(row['상태']).match(/^([^(\s]+)\s*(?:\((.*)\))?$/) || [];
            data.memberStatus = ROSTER_STATUS[label];
            if (!data.memberStatus) fail('상태는 활동중, 휴회, 탈퇴 중 하나로 적어 주세요.');
            else if (data.memberStatus === 'ACTIVE') data.statusMonth = '';
            else if (month) {
                data.statusMonth = rosterMonth(month);
                if (!data.statusMonth) fail('휴회·탈퇴 월을 탈퇴(2026-04)처럼 적어 주세요.');
            } else data.statusMonth = (member && member.memberStatus === data.memberStatus && member.statusMonth) || currentMonth;
        }

        const feeText = String(row['월회비']).replace(/[,\s원]/g, '');
        const graduated = feeText.match(/^(회비졸업|명예)(?:\((\d{4})\))?$/);
        if (graduated || feeText === '0') {
            const feeStatus = graduated && graduated[1] === '명예' ? 'HONORARY' : 'GRADUATED';
            const keptYear = member && getMemberFeeStatus(member) === feeStatus ? member.graduatedYear : currentYear;
            Object.assign(data, { monthlyFee: 0, feeStatus, graduatedYear: graduated && graduated[2] ? Number(graduated[2]) : keptYear });
        } else if (feeText === '유예') Object.assign(data, { monthlyFee: 0, feeStatus: 'DEFERRED', graduatedYear: null });
        else if (/^\d+$/.test(feeText)) Object.assign(data, { monthlyFee: Number(feeText), feeStatus: 'NORMAL', graduatedYear: null });
        else if (feeText) fail('월회비는 금액, 회비졸업, 명예, 유예 중 하나로 적어 주세요.');

        if (!member) {
            result.added.push({
                name: row.name, role: '일반회원', phone: '', address: '', aliases: '', memberStatus: 'ACTIVE', statusMonth: '',
                monthlyFee: defaultFee, feeStatus: 'NORMAL', graduatedYear: null, note: '', ...data
            });
            return;
        }
        const current = { role: '일반회원', memberStatus: 'ACTIVE', ...member, feeStatus: getMemberFeeStatus(member) };
        Object.keys(data).forEach(key => {
            if ((data[key] ?? '') === (current[key] ?? '')) delete data[key];
        });
        if (Object.keys(data).length) result.changed.push({ id: member.id, name: member.name, data });
    });
    return result;
}
