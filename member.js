// 회원 화면. 서버에서 받은 내용을 보여 주기만 하며 저장하는 코드는 없다. 계산은 calc.js를 쓴다.
const SESSION_KEY = 'ideale18_member_session';
const POLL_KEY = 'ideale18_member_poll';
const FONT_KEY = 'ideale18_member_font';
const TABLES = ['members', 'payments', 'transactions', 'events', 'meetings'];
const emptyState = () => ({ members: [], payments: [], transactions: [], events: [], meetings: [], settings: { ...DEFAULT_SETTINGS } });

let session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); // { token, expires }
let appState = emptyState();
let rev = null; // 아직 받은 자료가 없으면 null
const callApi = createApi(CONFIG.apiUrl, () => session && session.token);
const photos = createPhotos(callApi, 'ideale18-member-photos');

const view = {
    tab: 'status', search: '', memberId: '', showAmount: false,
    ym: CURRENT_YYYY_MM, detailYear: CURRENT_YEAR, fiscalYear: CURRENT_YEAR,
    statusFilter: 'ALL', ledgerFilter: 'ALL', chartMonth: ''
};

const byId = id => document.getElementById(id);
const esc = text => String(text ?? '').replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
const won = n => `${(Number(n) || 0).toLocaleString('ko-KR')}원`;
const compact = n => (n >= 10000 && n % 1000 === 0 ? `${n / 10000}만` : n.toLocaleString('ko-KR'));
const sum = (list, pick) => list.reduce((s, item) => s + (Number(pick(item)) || 0), 0);
const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '');
const matches = (...texts) => texts.join(' ').toLowerCase().includes(view.search.trim().toLowerCase());
const empty = text => `<div class="card empty">${text}</div>`;

function showToast(text) {
    byId('toast').textContent = text;
    byId('toast').classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => byId('toast').classList.remove('show'), 2500);
}

// ------------------------------------------------------------------ 로그인과 새로고침

function showLogin(message = '') {
    session = null;
    refreshing = false;
    localStorage.removeItem(SESSION_KEY);
    // 로그인이 끝나면 화면에 남은 회원 정보도 지운다
    appState = emptyState();
    rev = null;
    photos.clear();
    view.memberId = '';
    byId('main').innerHTML = '';
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    byId('app').hidden = true;
    byId('login').hidden = false;
    byId('loginMessage').textContent = message;
    byId('loginCode').focus();
}

async function submitLogin(e) {
    e.preventDefault();
    byId('loginButton').disabled = true;
    byId('loginMessage').textContent = '';
    try {
        session = await callApi('login', { role: 'member', code: byId('loginCode').value });
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        byId('loginCode').value = '';
        enterApp();
    } catch (err) {
        byId('loginMessage').textContent = err.message;
        byId('loginCode').select();
    } finally {
        byId('loginButton').disabled = false;
    }
}

function enterApp() {
    byId('login').hidden = true;
    byId('app').hidden = false;
    byId('main').innerHTML = empty('불러오는 중입니다.');
    refresh();
}

function showUpdated(text, failed = false) {
    byId('updated').textContent = text;
    byId('updated').classList.toggle('bad', failed);
}

let refreshing = false;
let updatedAt = '';
async function refresh() {
    if (!session || refreshing) return;
    // 켜 둔 채 날짜가 바뀌면 calc.js의 오늘 날짜도 새로 잡아야 한다
    if (new Date().toDateString() !== NOW_DATE.toDateString() && !document.querySelector('dialog[open]')) return location.reload();
    const started = session; // 받는 사이 로그아웃하면 결과를 버린다
    refreshing = true;
    byId('refreshButton').disabled = true;
    showUpdated('확인하는 중…');
    try {
        if (rev === null || (await callApi('rev')).rev !== rev) {
            const data = await callApi('memberSnapshot');
            if (session !== started) return;
            const next = emptyState();
            TABLES.forEach(table => { next[table] = data[table]; });
            next.members.sort((a, b) => a.sortOrder - b.sortOrder);
            data.settings.forEach(row => { next.settings[row.id] = row.value; });
            appState = next;
            if (rev === null) view.fiscalYear = getCurrentFiscalYear();
            rev = data.rev;
            render();
            photos.prefetch([...next.transactions, ...next.events, ...next.meetings].sort(byDateDesc).flatMap(row => row.receiptIds));
        }
        updatedAt = new Date().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        showUpdated(`마지막 업데이트 ${updatedAt}`);
    } catch (err) {
        if (session !== started) return;
        if (err.code === 'UNAUTHORIZED') showLogin('로그인 시간이 끝났거나 회원 코드가 바뀌었습니다. 다시 입력해 주세요.');
        else {
            if (!err.code) console.error(err);
            showUpdated(`새로고침 실패${updatedAt ? ` · ${updatedAt} 내용` : ''}`, true);
            if (rev === null) byId('main').innerHTML = empty(`${esc(err.code ? err.message : '화면을 표시하지 못했습니다.')}<br>잠시 뒤 '지금 새로고침'을 눌러 주세요.`);
        }
    } finally {
        if (session === started) refreshing = false;
        byId('refreshButton').disabled = false;
    }
}

let pollTimer = null;
const pollSeconds = () => Number(localStorage.getItem(POLL_KEY) ?? CONFIG.memberPollSeconds);
const autoRefresh = () => { if (pollSeconds() && !document.hidden) refresh(); };
function schedulePolling() {
    clearInterval(pollTimer);
    if (pollSeconds()) pollTimer = setInterval(autoRefresh, pollSeconds() * 1000);
}

// ------------------------------------------------------------------ 화면

function render() {
    const s = appState.settings;
    const now = computeYearlyFinancialSummary(getCurrentFiscalYear());
    document.title = `${s.clubName} 회비 안내`;
    byId('clubName').textContent = s.clubName;
    byId('officer').textContent = s.presidentName ? `회장 ${s.presidentName}` : '';
    byId('summaryYear').textContent = now.range.displayLabel;
    byId('balance').textContent = won(now.netBalance);
    byId('income').textContent = `+${won(now.totalIncome)}`;
    byId('expense').textContent = `-${won(now.totalExpense)}`;
    byId('account').textContent = `${s.bankName} ${s.accountNumber}`.trim() || '계좌가 등록되지 않았습니다.';
    byId('accountHolder').textContent = [s.accountHolder && `예금주 ${s.accountHolder}`, `월 회비 ${won(s.defaultMonthlyFee)}`].filter(Boolean).join(' · ');
    byId('copyAccount').hidden = !s.accountNumber;
    renderMain();
}

function renderMain() {
    if (rev === null) return;
    const main = byId('main');
    const focused = main.contains(document.activeElement) ? document.activeElement.dataset : null; // 다시 그려도 키보드 위치를 지킨다
    const opened = new Set([...main.querySelectorAll('details[open]')].map(el => el.dataset.key));
    document.querySelectorAll('.tabs button').forEach(button => button.setAttribute('aria-current', button.dataset.value === view.tab ? 'page' : 'false'));
    byId('search').placeholder = { status: '회원 이름 검색', ledger: '장부 내용·분류 검색', meetings: '장소·참석자·내용 검색', rules: '회칙에서 찾기 (예: 경조금)' }[view.tab];
    const member = view.tab === 'status' && getMemberById(view.memberId);
    main.innerHTML = member ? memberDetail(member) : { status: statusTab, ledger: ledgerTab, meetings: meetingsTab, rules: rulesTab }[view.tab]();
    main.querySelectorAll('details').forEach(el => { el.open = opened.has(el.dataset.key); });
    if (focused) [...main.querySelectorAll('[data-action], select')].find(el => ['action', 'key', 'value'].every(k => el.dataset[k] === focused[k]))?.focus({ preventScroll: true });
}

const chips = (action, current, items) => `<div class="chips">${items.map(([value, label]) =>
    `<button type="button" data-action="${action}" data-value="${value}" aria-pressed="${value === current}">${label}</button>`).join('')}</div>`;

const period = (key, label, options, current) => `<div class="period">
    <button type="button" data-action="step" data-key="${key}" data-value="-1" aria-label="이전">‹</button>
    <select data-key="${key}" aria-label="${label}">${options.map(([value, text]) => `<option value="${value}"${value === String(current) ? ' selected' : ''}>${text}</option>`).join('')}</select>
    <button type="button" data-action="step" data-key="${key}" data-value="1" aria-label="다음">›</button>
</div>`;

// 기록이 있는 첫 해부터 내년까지
function recordYears() {
    const years = [...appState.payments.map(p => p.targetMonth), ...appState.transactions.map(t => t.date), ...appState.meetings.map(m => m.date), ...appState.events.map(e => e.date)]
        .map(text => parseInt(text, 10)).filter(y => y > 1900);
    years.push(getCurrentFiscalYear());
    const first = years.reduce((a, b) => Math.min(a, b), CURRENT_YEAR);
    const last = years.reduce((a, b) => Math.max(a, b), CURRENT_YEAR + 1);
    return Array.from({ length: last - first + 1 }, (_, i) => last - i);
}
const yearOptions = suffix => recordYears().map(y => [String(y), `${y}년${suffix}`]);
const monthOptions = () => recordYears().flatMap(y => Array.from({ length: 12 }, (_, i) => [`${y}-${String(12 - i).padStart(2, '0')}`, `${y}년 ${12 - i}월`]));

const photoButton = (ids, title) => (ids && ids.length
    ? `<button type="button" class="small photo" data-action="photo" data-ids="${esc(ids.join(','))}" data-title="${esc(title)}">사진 보기${ids.length > 1 ? ` (${ids.length}장)` : ''}</button>` : '');

const STATUS_LABELS = { ...EXEMPT_LABELS, PAID: '입금완료', PARTIAL: '일부 입금', UNPAID: '입금전', FUTURE: '예정' };

// ------------------------------------------------------------------ 회비 내역

// 탈퇴 회원은 탈퇴한 해까지, 그 뒤에는 회비를 낸 해에만 보인다
function isShownInYear(member, year) {
    return member.memberStatus !== 'WITHDRAWN' || member.statusMonth > `${year}-01`
        || appState.payments.some(p => p.memberId === member.id && p.targetMonth.startsWith(`${year}-`) && p.amount > 0);
}

function statusTab() {
    const year = Number(view.ym.slice(0, 4));
    const month = Number(view.ym.slice(5));
    const rows = appState.members.filter(m => isShownInYear(m, year)).map(member => {
        const cell = analyzeAnnualMemberStatus(member, year).months[month - 1];
        const group = cell.status === 'PAID' ? 'PAID' : ['UNPAID', 'PARTIAL'].includes(cell.status) ? 'UNPAID' : 'EXEMPT';
        return { member, cell, group, owed: getUnpaidWithCarry(member, year).total };
    }).filter(row => !['WITHDRAWN', 'BEFORE_JOIN'].includes(row.cell.status));
    const of = group => rows.filter(row => row.group === group);
    const paid = of('PAID'), unpaid = of('UNPAID');
    const due = paid.length + unpaid.length;
    const owedTotal = sum(rows, r => r.owed);
    const shown = (view.statusFilter === 'ALL' ? rows : of(view.statusFilter)).filter(row => matches(row.member.name, row.member.role));
    return `${period('ym', '조회할 달', monthOptions(), view.ym)}
        ${due ? `<div class="progress"><span>${month}월 납부율</span><progress max="${due}" value="${paid.length}"></progress><span>${paid.length}/${due}명 (${Math.round(paid.length / due * 100)}%)</span></div>` : ''}
        <div class="stats">
            <button type="button" class="stat ok" data-action="statusFilter" data-value="PAID"><span>${month}월분 입금 (완료 ${paid.length}명)</span><strong class="good">${won(sum(rows, r => r.cell.paidSum))}</strong></button>
            <button type="button" class="stat warn" data-action="statusFilter" data-value="UNPAID"><span>${month}월 입금전 ${unpaid.length}명</span><strong class="bad">${won(sum(unpaid, r => getMissingFee(r.cell)))}</strong>${owedTotal ? `<span>누적 ${won(owedTotal)}</span>` : ''}</button>
        </div>
        ${chips('statusFilter', view.statusFilter, [['ALL', `전체 ${rows.length}`], ['PAID', `입금완료 ${paid.length}`], ['UNPAID', `입금전 ${unpaid.length}`], ['EXEMPT', `면제·기타 ${of('EXEMPT').length}`]])}
        ${shown.length ? `<div class="list">${shown.map(memberRow).join('')}</div>` : empty('해당하는 회원이 없습니다.')}`;
}

function memberRow({ member, cell, owed }) {
    const role = ['', '회원', '일반회원', '정회원'].includes(member.role) ? '' : `<span class="role">${esc(member.role)}</span>`;
    return `<button type="button" class="member" data-action="member" data-value="${esc(member.id)}">
        <span><b>${esc(member.name)}</b>${role}${owed ? `<small>누적 입금전 ${won(owed)}</small>` : ''}</span>
        <span class="pill ${cell.status}">${STATUS_LABELS[cell.status]}</span></button>`;
}

function monthCell(cell) {
    const label = cell.forced ? '완납' : cell.status === 'PAID' && !cell.paidSum ? '할인' : { PAID: '입금', PARTIAL: '일부', UNPAID: '입금전', FUTURE: '·', GRADUATED: '졸업' }[cell.status] || STATUS_LABELS[cell.status];
    const amount = view.showAmount && cell.paidSum ? compact(cell.paidSum) : label;
    const date = cell.paidSum && cell.latestPayDate ? `<span>${cell.latestPayDate.slice(5).replace('-', '.')}</span>` : '';
    const lump = view.showAmount && cell.lumpSum ? `<span>총 ${compact(cell.lumpSum)}</span>` : '';
    return `<div class="cell ${cell.status}">${cell.label}<span>${amount}</span>${date}${lump}</div>`;
}

function memberDetail(member) {
    const payments = appState.payments.filter(p => p.memberId === member.id);
    const annual = analyzeAnnualMemberStatus(member, view.detailYear);
    const owed = getUnpaidWithCarry(member, CURRENT_YEAR);
    const exempt = EXEMPT_LABELS[getMemberFeeStatus(member, CURRENT_YEAR)];
    const state = EXEMPT_LABELS[member.memberStatus] || '활동중';
    const pill = owed.total ? ['UNPAID', '입금전 있음'] : exempt ? [getMemberFeeStatus(member, CURRENT_YEAR), exempt] : ['PAID', '입금전 없음'];
    const info = [
        ['연락처', esc(member.phone || '-')],
        ['입회연월', esc(member.joinMonth || '-')],
        ['월회비', exempt || won(getMonthlyFee(member, CURRENT_YYYY_MM))],
        ['회원 상태', state + (member.statusMonth && state !== '활동중' ? ` (${esc(member.statusMonth)})` : '')],
        ['전체 누적 입금액', `<span class="good">${won(sum(payments, p => p.amount))}</span>`],
        ['누적 입금전 금액', `<span class="${owed.total ? 'bad' : ''}">${won(owed.total)}</span>${owed.carried ? `<div class="sub">이월 ${won(owed.carried)} 포함</div>` : ''}`],
        ['주소', esc(member.address || '미등록'), true],
        ...(member.note ? [['비고', esc(member.note), true]] : [])
    ];
    return `<button type="button" data-action="back">← 전체 회원 목록으로</button>
        <section class="card">
            <div class="head"><h2>${esc(member.name)} <span class="sub">${esc(member.role)}</span></h2><span class="pill ${pill[0]}">${pill[1]}</span></div>
            <dl class="info">${info.map(([label, value, wide]) => `<div${wide ? ' class="wide"' : ''}><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
            <button type="button" class="small photo" data-action="address">주소 변경 요청</button>
        </section>
        ${period('detailYear', '조회할 해', yearOptions(' 월회비'), view.detailYear)}
        <section class="card">
            <div class="head"><div><b>입금 ${won(annual.paidTotalAmount)}</b>${annual.isAnnualPaid ? ' <span class="pill PAID">완납</span>' : ''}${annual.unpaidTotalAmount ? `<div class="bad">입금전 ${won(annual.unpaidTotalAmount)}</div>` : ''}</div>
                <button type="button" class="small" data-action="amount" aria-pressed="${view.showAmount}">금액 ${view.showAmount ? '숨기기' : '보기'}</button></div>
            <div class="months">${annual.months.map(monthCell).join('')}</div>
        </section>
        ${paymentHistory(payments)}${meetingHistory(member)}`;
}

// 같은 날 낸 회비는 한 건으로 묶고 유예·완납처리는 따로 적는다
function paymentHistory(payments) {
    // 여러 달로 나뉜 입금은 같은 메모가 되풀이되므로 한 번만 적는다. 회원 이름뿐인 메모는 뺀다
    const notes = parts => [...new Set(parts.map(p => depositNote(p.memo)))].filter(note => note && note !== getMemberById(parts[0].memberId)?.name).join(', ');
    const deposits = [...groupDeposits(payments).values()].map(parts => {
        const months = parts.map(p => p.targetMonth);
        const off = sum(parts, p => p.discount);
        return { date: parts[0].payDate, note: notes(parts), text: `${months.length > 1 ? `${months[0]}~${months[months.length - 1]} (${months.length}개월)` : months[0]} 회비${off ? ` · 할인 ${won(off)}` : ''}`, amount: `<span class="money good">+${won(sum(parts, p => p.amount))}</span>` };
    });
    const others = payments.filter(p => !depositKey(p)).map(p => ({ date: p.payDate, note: p.isDeferred ? notes([p]) : '', text: `${p.targetMonth} 회비`, amount: `<span class="money">${p.isDeferred ? '유예' : '완납처리'}</span>` }));
    const rows = [...deposits, ...others].sort(byDateDesc);
    return `<details class="card" data-key="payments"><summary>상세 입금 내역 (${rows.length}건)</summary><div class="rows">${rows.length
        ? rows.map(r => `<div class="row"><span>${r.text}<div class="sub">${esc(r.date)}${r.note ? ` · ${esc(r.note)}` : ''}</div></span>${r.amount}</div>`).join('') : empty('입금 내역이 없습니다.')}</div></details>`;
}

function meetingHistory(member) {
    const list = appState.meetings.filter(m => m.attendeeIds.includes(member.id) || m.attendeeNames.includes(member.name)).sort(byDateDesc);
    return list.length ? `<details class="card" data-key="attended"><summary>정기모임 참석 (${list.length}회)</summary><div class="rows">${list.map(m =>
        `<div class="row"><span>${esc(m.place)}<div class="sub">${esc(m.date)}</div></span>${photoButton(m.receiptIds, m.place)}</div>`).join('')}</div></details>` : '';
}

// ------------------------------------------------------------------ 결산장부

// 모임 지출 내용에 들어 있는 참석자 이름은 빼고 인원만 보인다. 이름은 모임 탭에 있다.
const ledgerText = t => (t.description || '-').replace(/^(\[정기모임 식사비\].*?\(참석 [^:)]*):.*?(?= · |\))/, '$1');

function ledgerTab() {
    const f = computeYearlyFinancialSummary(view.fiscalYear);
    const inYear = date => date >= f.range.startDate && date <= f.range.endDate;
    const payments = appState.payments.filter(p => p.amount && inYear(p.payDate));
    const transactions = appState.transactions.filter(t => inYear(t.date)).sort(byDateDesc);
    const shown = transactions.filter(t => (view.ledgerFilter === 'ALL' || t.type === view.ledgerFilter) && matches(t.date, t.category, t.description));
    const count = type => transactions.filter(t => t.type === type).length;
    const rows = [['전년 이월금', won(f.carryOver)], ['회비 수입', `+${won(f.totalFeeIncome)}`, 'good'], ['기타 수입', `+${won(f.totalExtraIncome)}`, 'good'], ['총 지출', `-${won(f.totalExpense)}`, 'bad'], ['결산 잔액', won(f.netBalance)]];
    return `${period('fiscalYear', '결산 연도', yearOptions(' 결산'), view.fiscalYear)}
        <section class="card"><h2>${f.range.longLabel} 결산</h2><dl class="info">${rows.map(([label, value, color = '']) => `<div><dt>${label}</dt><dd class="${color}">${value}</dd></div>`).join('')}</dl></section>
        ${monthlyChart(f.range.months, payments, transactions)}
        ${feeByMonth(f, payments)}
        ${chips('ledgerFilter', view.ledgerFilter, [['ALL', `전체 ${transactions.length}`], ['INCOME', `기타 수입 ${count('INCOME')}`], ['EXPENSE', `지출 ${count('EXPENSE')}`]])}
        ${shown.length ? `<div class="list">${shown.map(t => `<article class="card"><div class="head"><div><div class="sub">${esc(t.date)} · ${esc(t.category)}</div><b>${esc(ledgerText(t))}</b></div>
            <span class="money ${t.type === 'INCOME' ? 'good' : 'bad'}">${t.type === 'INCOME' ? '+' : '-'}${won(t.amount)}</span></div>${photoButton(t.receiptIds, ledgerText(t))}</article>`).join('')}</div>` : empty('해당하는 내역이 없습니다.')}`;
}

function monthlyChart(months, payments, transactions) {
    const data = months.map(m => ({
        ...m,
        income: sum(payments.filter(p => p.payDate.startsWith(m.ym)), p => p.amount) + sum(transactions.filter(t => t.type === 'INCOME' && t.date.startsWith(m.ym)), t => t.amount),
        expense: sum(transactions.filter(t => t.type === 'EXPENSE' && t.date.startsWith(m.ym)), t => t.amount)
    }));
    const max = Math.max(...data.map(d => Math.max(d.income, d.expense)));
    if (!max) return '';
    const picked = data.find(d => d.ym === view.chartMonth);
    const bar = (kind, value) => `<span class="${kind}" style="height:${value > 0 ? Math.max(2, value / max * 100) : 0}%"></span>`;
    const text = d => `${d.month}월 수입 ${won(d.income)}, 지출 ${won(d.expense)}`;
    return `<section class="card"><h2>월별 수입·지출</h2>
        <div class="legend"><span><i class="i"></i>수입 (회비 포함)</span><span><i class="e"></i>지출</span></div>
        <div class="chart">${data.map(d => `<button type="button" data-action="chart" data-value="${d.ym}" aria-pressed="${d === picked}" aria-label="${text(d)}" title="${text(d)}"><span class="bars">${bar('i', d.income)}${bar('e', d.expense)}</span>${d.month}<span class="unit">월</span></button>`).join('')}</div>
        <p class="chart-note">${picked ? text(picked) : `가장 큰 금액 ${won(max)} · 막대를 누르면 금액이 나옵니다.`}</p></section>`;
}

// 그해에 들어온 회비를 몇 월분인지로 나눈다
function feeByMonth(f, payments) {
    const groups = [['prev', '지난 기간 회비', p => p.targetMonth < f.range.startYm],
        ...f.range.months.map(m => [m.ym, `${m.label} 회비`, p => p.targetMonth === m.ym]),
        ['next', '다음 기간 회비 선납', p => p.targetMonth > f.range.endYm]];
    return `<details class="card" data-key="fees"><summary>회비 입금 내역 <span class="good">+${won(f.totalFeeIncome)}</span></summary><div class="rows">${groups.map(([key, label, test]) => {
        const list = payments.filter(test);
        if (!list.length) return '';
        const names = new Map();
        list.forEach(p => { const name = getMemberById(p.memberId)?.name || '삭제된 회원'; names.set(name, (names.get(name) || 0) + 1); });
        return `<div class="row"><span><b>${label}</b><div class="sub">${[...names].map(([name, n]) => esc(name) + (n > 1 ? `(${n}건)` : '')).join(', ')}</div></span><span class="money">${won(sum(list, p => p.amount))}</span></div>`;
    }).join('') || empty('입금 내역이 없습니다.')}</div></details>`;
}

// ------------------------------------------------------------------ 모임·경조

function meetingsTab() {
    const range = getFiscalYearDateRange(view.fiscalYear);
    const inYear = row => row.date >= range.startDate && row.date <= range.endDate;
    const linked = new Set(appState.meetings.flatMap(meetingTxIds));
    // 모임으로 등록하지 않고 장부에만 적은 식사비도 함께 보인다
    const ledgerOnly = appState.transactions.filter(t => t.type === 'EXPENSE' && !linked.has(t.id) && (t.category === '식비/모임비' || t.description.includes('정기모임')))
        .map(t => ({ date: t.date, place: ledgerText(t), amount: t.amount, receiptIds: t.receiptIds, attendeeNames: [], totalPeople: 0, memo: '' }));
    const meetings = [...appState.meetings, ...ledgerOnly].filter(m => inYear(m) && matches(m.date, m.place, m.attendeeNames.join(' '), m.memo, m.minutes)).sort(byDateDesc);
    const events = appState.events.map(e => ({ ...e, who: getMemberById(e.memberId)?.name || e.memberName || '기타' }))
        .filter(e => inYear(e) && matches(e.date, e.category, e.who, e.note)).sort(byDateDesc);
    return `${period('fiscalYear', '조회할 해', yearOptions(' 모임·경조'), view.fiscalYear)}
        <h2>정기모임 ${meetings.length}건${meetings.length ? ` · 식사비 ${won(sum(meetings, m => m.amount))}` : ''}</h2>
        ${meetings.length ? `<div class="list">${meetings.map(m => {
            const people = m.totalPeople || m.attendeeNames.length;
            const spent = usesLedgerTx(m) ? appState.transactions.filter(t => meetingTxIds(m).includes(t.id)) : [];
            return `<article class="card"><div class="head"><b>${esc(m.place)}</b><span class="pill ${people ? 'PAID' : ''}">${people ? `참석 ${people}명` : '장부 지출'}</span></div>
                <div class="sub">${esc(m.date)}${m.amount ? ` · ${spent.length ? '지출' : '식사비'} ${won(m.amount)}` : ''}</div>
                ${spent.length > 1 ? `<div class="rows">${spent.map(t => `<div class="row"><span>${esc(ledgerText(t))}</span><span class="money">${won(t.amount)}</span></div>`).join('')}</div>` : ''}
                ${m.attendeeNames.length ? `<div>참석: ${esc(m.attendeeNames.join(', '))}</div>` : ''}${m.memo ? `<div>메모: ${esc(m.memo)}</div>` : ''}${m.minutes ? `<details data-key="minutes-${esc(m.id)}"><summary>회의록</summary><div class="minutes">${esc(m.minutes)}</div></details>` : ''}${photoButton(m.receiptIds, m.place)}</article>`;
        }).join('')}</div>` : empty('해당하는 모임이 없습니다.')}
        <h2>경조사·특별회비 ${events.length}건</h2>
        ${events.length ? `<div class="list">${events.map(e => {
            const income = e.type.startsWith('수입');
            return `<article class="card"><div class="head"><div><div class="sub">${esc(e.date)} · ${esc(e.type)}</div><b>${esc(e.category || '경조사')} · ${esc(e.who)}</b></div>
                <span class="money ${income ? 'good' : 'bad'}">${income ? '+' : '-'}${won(e.amount)}</span></div>${e.note ? `<div>${esc(e.note)}</div>` : ''}${photoButton(e.receiptIds, e.category)}</article>`;
        }).join('')}</div>` : empty('해당하는 경조사가 없습니다.')}`;
}

// ------------------------------------------------------------------ 회칙

function rulesTab() {
    const text = appState.settings.rules;
    if (!text) return empty('아직 등록된 회칙이 없습니다.');
    const found = rulesHtml(text, view.search);
    if (!found) return empty('찾는 말이 회칙에 없습니다.');
    return `${view.search.trim() ? '' : '<button type="button" data-action="rulesAll">모두 펼치기·접기</button>'}<div class="rules">${found}</div>`;
}

// ------------------------------------------------------------------ 창과 사진

// 회원 상세와 창은 열 때 방문 기록을 한 칸 쌓아 휴대폰의 뒤로가기로 닫힌다. 화면에서 닫으면 그 한 칸을 되돌린다.
const openLayer = () => history.pushState({ layer: true }, '');
let skipPops = 0;

function back() {
    if (!document.querySelector('dialog[open]') && !view.memberId) return;
    closeLayer();
    skipPops++;
    history.back();
}

function closeLayer() {
    const dialog = document.querySelector('dialog[open]');
    if (dialog) dialog.close();
    else if (view.memberId) {
        view.memberId = '';
        renderMain();
    }
}

// 사진마다 받는 대로 보여 준다
function openPhotos(ids, title) {
    byId('photoTitle').textContent = title || '사진';
    byId('photoBody').replaceChildren(...ids.map(id => {
        const box = document.createElement('div');
        box.textContent = '사진을 불러오는 중입니다.';
        photos.load(id).then(url => {
            const img = new Image();
            img.alt = title;
            img.onerror = () => img.replaceWith('이 기기에서 열 수 없는 사진입니다. 브라우저를 최신으로 업데이트해 주세요.');
            img.src = url;
            box.replaceChildren(img);
        }, err => {
            if (err.code === 'UNAUTHORIZED') showLogin('다시 로그인해 주세요.');
            else box.textContent = err.message;
        });
        return box;
    }));
    openLayer();
    byId('photoDialog').showModal();
}

async function copyText(text, done) {
    try {
        await navigator.clipboard.writeText(text);
        showToast(done);
    } catch (err) {
        prompt('복사해서 사용하세요.', text);
    }
}

function openAddress() {
    const member = getMemberById(view.memberId);
    byId('addressMember').textContent = `${member.name}님 현재 주소: ${member.address || '미등록'}`;
    byId('newAddress').value = member.address;
    byId('newPhone').value = member.phone;
    openLayer();
    byId('addressDialog').showModal();
}

function addressRequest() {
    const member = getMemberById(view.memberId);
    const address = byId('newAddress').value.trim();
    const phone = byId('newPhone').value.trim();
    if (!address) {
        showToast('새 주소를 입력해 주세요.');
        return '';
    }
    return `[${appState.settings.clubName}] ${member.name}님 주소 변경 요청\n새 주소: ${address}${phone && phone !== member.phone ? `\n새 연락처: ${phone}` : ''}`;
}

// ------------------------------------------------------------------ 조작

function setTab(tab) {
    back();
    view.tab = tab;
    view.search = byId('search').value = '';
    renderMain();
}

function setPeriod(key, value) {
    view[key] = key === 'ym' ? value : Number(value);
    view.chartMonth = '';
    renderMain();
}

const ACTIONS = {
    refresh,
    logout: () => showLogin(),
    font: () => {
        localStorage.setItem(FONT_KEY, localStorage.getItem(FONT_KEY) === 'large' ? '' : 'large');
        applyFont();
    },
    tab: value => setTab(value),
    ledger: value => { view.ledgerFilter = value; view.fiscalYear = getCurrentFiscalYear(); setTab('ledger'); },
    statusFilter: value => { view.statusFilter = value; renderMain(); },
    ledgerFilter: value => { view.ledgerFilter = value; renderMain(); },
    amount: () => { view.showAmount = !view.showAmount; renderMain(); },
    rulesAll: () => {
        const all = [...byId('main').querySelectorAll('.rules details')];
        const open = !all.every(el => el.open);
        all.forEach(el => { el.open = open; });
    },
    chart: value => { view.chartMonth = value; renderMain(); },
    step: (value, { key }) => {
        // 목록은 최신순이다
        const options = [...document.querySelector(`select[data-key="${key}"]`).options].map(o => o.value);
        const next = options[options.indexOf(String(view[key])) - Number(value)];
        if (next) setPeriod(key, next);
    },
    member: value => {
        view.memberId = value;
        view.detailYear = Number(view.ym.slice(0, 4));
        openLayer();
        renderMain();
        scrollTo(0, byId('searchForm').offsetTop);
    },
    back,
    photo: (value, { ids, title }) => openPhotos(ids.split(','), title),
    copyAccount: () => {
        const s = appState.settings;
        copyText([s.bankName, s.accountNumber, s.accountHolder].filter(Boolean).join(' '), '계좌번호를 복사했습니다.');
    },
    address: openAddress,
    copyAddress: () => {
        const text = addressRequest();
        if (text) copyText(text, '복사했습니다. 회장님 카톡에 붙여넣어 주세요.');
    },
    sendAddress: () => {
        const text = addressRequest();
        const phone = (appState.members.find(m => m.role === '회장')?.phone || '').replace(/\D/g, '');
        if (!text) return;
        location.href = `sms:${phone}?&body=${encodeURIComponent(text)}`;
        showToast(phone ? '문자 앱에서 전송을 눌러 주세요.' : '회장님 연락처가 없습니다. 문자 앱에서 받는 사람을 골라 주세요.');
    }
};

function applyFont() {
    const large = localStorage.getItem(FONT_KEY) === 'large';
    document.documentElement.classList.toggle('large', large);
    byId('fontButton').textContent = large ? '글자 보통' : '글자 크게';
}

document.addEventListener('click', e => {
    const button = e.target.closest('[data-action]');
    if (button) ACTIONS[button.dataset.action](button.dataset.value, button.dataset);
});
byId('main').addEventListener('change', e => { if (e.target.dataset.key) setPeriod(e.target.dataset.key, e.target.value); });
byId('search').addEventListener('input', e => {
    view.search = e.target.value;
    if (view.memberId) back(); // 상세를 닫고 목록에서 찾는다
    else renderMain();
});
byId('searchForm').addEventListener('submit', e => {
    e.preventDefault();
    byId('search').blur();
    const found = byId('main').querySelectorAll('.member');
    if (view.search.trim() && found.length === 1) found[0].click();
});
byId('loginForm').addEventListener('submit', submitLogin);
document.querySelectorAll('dialog').forEach(dialog => {
    dialog.addEventListener('cancel', e => { e.preventDefault(); back(); }); // Esc
    dialog.addEventListener('click', e => { if (e.target === dialog) back(); }); // 창 바깥
});
addEventListener('popstate', () => { if (skipPops) skipPops--; else closeLayer(); });

// 좌우로 밀어 메뉴를 옮긴다
let touchStart = null;
document.addEventListener('touchstart', e => {
    touchStart = e.touches.length === 1 && e.target.closest('main') ? e.touches[0] : null;
}, { passive: true });
document.addEventListener('touchend', e => {
    if (!touchStart || view.memberId) return;
    const dx = e.changedTouches[0].clientX - touchStart.clientX;
    const dy = e.changedTouches[0].clientY - touchStart.clientY;
    if (Math.abs(dx) < 65 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    const tabs = ['status', 'ledger', 'meetings', 'rules'];
    const next = tabs[tabs.indexOf(view.tab) + (dx < 0 ? 1 : -1)];
    if (next) setTab(next);
}, { passive: true });

const pollChoices = [...new Set([30, 60, 300, CONFIG.memberPollSeconds])].sort((a, b) => a - b);
byId('pollSelect').innerHTML = [...pollChoices, 0].map(s => `<option value="${s}">${!s ? '끄기' : s % 60 ? `${s}초` : `${s / 60}분`}</option>`).join('');
byId('pollSelect').value = pollSeconds();
byId('pollSelect').addEventListener('change', e => {
    localStorage.setItem(POLL_KEY, e.target.value);
    schedulePolling();
});
document.addEventListener('visibilitychange', autoRefresh);
addEventListener('online', autoRefresh);

applyFont();
schedulePolling();
if (session && session.expires > Date.now()) enterApp();
else showLogin();
