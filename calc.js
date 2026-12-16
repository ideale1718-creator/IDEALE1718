// 회비·결산 계산. 관리 화면과 회원 화면이 함께 쓰며, 전역 appState를 읽기만 한다.
const DEFAULT_MEMBER_ROLES = ['회장', '부회장', '재무', '감사', '고문', '명예회장', '운영위원', '정회원', '일반회원', '신입회원', '명예회원'];
const DEFAULT_EVENT_CATEGORIES = ['결혼(축의금)', '부고(조의금)', '근조화환', '축하화환', '칠순/팔순', '병문안/위로금', '특별회비모금'];
const DEFAULT_EXPENSE_CATEGORIES = ['식비/모임비', '경조사비', '근조화환', '축하화환', '추석 선물비', '설 선물비', '운영비/비품', '야유회/행사비', '기타지출'];
const DEFAULT_INCOME_CATEGORIES = ['찬조금/특별기부', '이자수입', '특별회비모금', '기타수입'];
const NOW_DATE = new Date();
const CURRENT_YEAR = NOW_DATE.getFullYear();
const CURRENT_MONTH = NOW_DATE.getMonth() + 1;
const CURRENT_YYYY_MM = `${CURRENT_YEAR}-${String(CURRENT_MONTH).padStart(2, '0')}`;
const CURRENT_YYYY_MM_DD = `${CURRENT_YYYY_MM}-${String(NOW_DATE.getDate()).padStart(2, '0')}`;

// 서버에 아직 저장된 값이 없을 때 쓰는 기본 설정
const DEFAULT_SETTINGS = {
    clubName: '이데알레18기',
    fiscalStartMonth: 1,
    defaultMonthlyFee: 30000,
    feeEffectiveFrom: '',
    prevMonthlyFee: 20000,
    annualDiscount: 30000, // 연회비를 한 번에 낼 때 깎아 주는 금액. 0이면 할인하지 않는다
    carryOverBalance: 0,
    carryOverByYear: {},
    bankName: '',
    accountNumber: '',
    accountHolder: '',
    presidentName: '',
    rules: '', // 회칙. 쓰는 법은 rules.js
    customRoles: [...DEFAULT_MEMBER_ROLES],
    customEventCategories: [...DEFAULT_EVENT_CATEGORIES],
    customExpenseCategories: [...DEFAULT_EXPENSE_CATEGORIES],
    customIncomeCategories: [...DEFAULT_INCOME_CATEGORIES]
};

// 모임의 linkedTxId: 모임이 만든 식사비 지출은 그 id, 장부에서 가져온 지출은 'ledger:id,!id,…' (!는 장부에 참석인원을 표시하지 않는 지출)
// 가져온 지출은 모임을 고치거나 지워도 장부에 그대로 둔다.
const LEDGER_LINK = 'ledger:';
const usesLedgerTx = meeting => (meeting.linkedTxId || '').startsWith(LEDGER_LINK);

function meetingTxIds(meeting) {
    const link = meeting.linkedTxId || '';
    return (usesLedgerTx(meeting) ? link.slice(LEDGER_LINK.length).replace(/!/g, '') : link).split(',').filter(Boolean);
}

const showsAttendees = (meeting, txId) => !(meeting.linkedTxId || '').slice(LEDGER_LINK.length).split(',').includes(`!${txId}`);

// 지출이 하나뿐이면 늘 참석인원을 표시한다
const makeLedgerLink = (txIds, isShown) => (txIds.length ? LEDGER_LINK + txIds.map(id => (txIds.length === 1 || isShown(id) ? id : `!${id}`)).join(',') : '');

function getMemberById(id) {
    return appState.members.find(m => m.id === id) || null;
}

function getMemberFeeStatus(member, targetYmOrYear = null) {
    if (!member) return 'NORMAL';
    if (member.feeStatus === 'GRADUATED' || member.feeStatus === 'HONORARY') { // 둘 다 적용 연도부터 면제
        const gradYear = parseInt(member.graduatedYear, 10);
        if (targetYmOrYear !== null && targetYmOrYear !== undefined && !Number.isNaN(gradYear) && gradYear > 0) {
            const targetYear = parseInt(String(targetYmOrYear).slice(0, 4), 10);
            if (!Number.isNaN(targetYear) && targetYear < gradYear) return 'NORMAL';
        }
        return member.feeStatus;
    }
    if (member.feeStatus === 'DEFERRED') return 'DEFERRED';
    if (Number(member.monthlyFee) === 0) return 'GRADUATED';
    return 'NORMAL';
}

function getMonthlyFee(member, targetYm) {
    if (!member || getMemberFeeStatus(member, targetYm) !== 'NORMAL') return 0;
    const defaultFee = Number(appState.settings.defaultMonthlyFee) || 30000;
    const memberFee = Number(member.monthlyFee) || defaultFee;
    const ownFrom = member.feeFrom || ''; // 회원별 적용 시작 월. 없으면 공통 시점을 따른다
    const effectiveFrom = ownFrom || (appState.settings.feeEffectiveFrom || '').trim();
    if (effectiveFrom && targetYm && targetYm < effectiveFrom) {
        const prevFee = Number(appState.settings.prevMonthlyFee);
        const basePrev = Number.isNaN(prevFee) ? memberFee : prevFee;
        if (ownFrom || memberFee === defaultFee) return basePrev;
    }
    return memberFee;
}

// 그 달에 실제로 받아야 할 회비. 연회비 할인으로 깎아 준 금액(payments.discount)은 뺀다.
function getRequiredFeeForMemberAndMonth(member, targetYm) {
    if (!member) return 0;
    const discount = getPaymentsForMemberMonth(member.id, targetYm).reduce((s, p) => s + (Number(p.discount) || 0), 0);
    return Math.max(0, getMonthlyFee(member, targetYm) - discount);
}

function getAnnualDiscount() {
    return Number(appState.settings.annualDiscount ?? DEFAULT_SETTINGS.annualDiscount) || 0;
}

// 그 달에 더 받을 회비. 가입 전·휴회·면제·유예인 달은 0이다.
function getMissingFee(cell) {
    return ['UNPAID', 'PARTIAL', 'FUTURE'].includes(cell.status) ? Math.max(0, cell.requiredPerMonth - cell.paidSum) : 0;
}

// 입금액을 앞 달부터 회비만큼 채운다. 할인액은 돈이 모자라는 뒤쪽 달에 붙고, 남는 돈은 마지막 달에 더한다.
function splitFee(cells, amount, discount = 0) {
    const rows = [];
    cells.forEach(cell => {
        const missing = getMissingFee(cell);
        const paid = Math.min(amount, missing);
        const off = Math.min(discount, missing - paid);
        amount -= paid;
        discount -= off;
        if (paid || off) rows.push({ ym: cell.ym, amount: paid, discount: off });
    });
    if (amount > 0 && rows.length) rows[rows.length - 1].amount += amount;
    return rows;
}

// 회장이 받지 않고 완납으로 정한 달의 기록. 입금액은 0이고 discount에 면제한 금액이 들어간다.
const FORCED_METHOD = '완납처리';

// 같은 회원이 같은 날 낸 회비는 한 번의 입금으로 본다. 유예와 강제 완납은 입금이 아니므로 ''.
// shortcut: 같은 날 두 번 이체해도 한 입금으로 합친다. 따로 보여야 하면 입금마다 묶음 번호를 저장한다.
function depositKey(p) {
    return p.isDeferred || p.method === FORCED_METHOD ? '' : `${p.memberId}|${p.payDate || `${p.targetMonth}-01`}`;
}

// 입금별로 묶고 각 입금 안은 귀속월 순서로 둔다
function groupDeposits(payments) {
    const groups = new Map();
    payments.forEach(p => {
        const key = depositKey(p);
        if (!key) return;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(p);
    });
    groups.forEach(parts => parts.sort((a, b) => a.targetMonth.localeCompare(b.targetMonth)));
    return groups;
}

// 메모에서 자동으로 붙은 기간·할인 문구를 뺀, 통장 내용이나 직접 적은 글
function depositNote(memo) {
    return (memo || '')
        .replace(/(?:^| · )일괄(?:입금)? [\d,]+원 \(.*\)$/, '')
        .replace(/(?:^| · )연회비 할인 완납$/, '')
        .replace(/^\d{4}-\d{2} 정기회비(?: \(선납금\))?$/, '');
}

// 일부 입금이 없다고 치고 계산한다
function withoutPayments(rows, calculate) {
    const saved = appState.payments;
    const skip = new Set(rows);
    try {
        appState.payments = saved.filter(p => !skip.has(p));
        return calculate();
    } finally {
        appState.payments = saved;
    }
}

// 입금액을 from~to 달의 회비로 나눈다. waive면 모자라는 금액을 할인으로 채워 기간 전체를 완납으로 만든다.
function splitFeeOverRange(member, from, to, amount, waive) {
    const cells = [];
    for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
        cells.push(...analyzeAnnualMemberStatus(member, year).months.filter(c => c.ym >= from && c.ym <= to));
    }
    const need = cells.reduce((s, c) => s + getMissingFee(c), 0);
    const short = Math.max(0, need - amount);
    return {
        rows: splitFee(cells, amount, waive ? short : 0),
        need, short,
        extra: Math.max(0, amount - need),
        skipped: cells.filter(c => !getMissingFee(c)).map(c => c.ym)
    };
}

// 연회비 금액을 냈는데 다른 달에 나뉘어 그해가 완납으로 안 잡힌 입금을 찾는다. 예: 3월에 낸 330,000원이 다음 해 1월까지 걸친 경우
function findMisplacedAnnualPayments() {
    const found = [];
    groupDeposits(appState.payments).forEach(rows => {
        const { memberId, payDate } = rows[0];
        const member = getMemberById(memberId);
        const amount = rows.reduce((s, p) => s + (Number(p.amount) || 0), 0);
        const annualFee = getMonthlyFee(member, payDate.slice(0, 7)) * 12;
        if (!annualFee || (amount !== annualFee && amount !== annualFee - getAnnualDiscount())) return;
        const [plan] = withoutPayments(rows, () => feeSplitPlans(member, payDate.slice(0, 7), amount));
        const year = Number(plan.rows[0].ym.slice(0, 4));
        const fillsYear = plan.rows.length === 12 && plan.rows.every(r => r.ym.startsWith(`${year}-`));
        if (fillsYear && !analyzeAnnualMemberStatus(member, year).isAnnualPaid) found.push({ member, payDate, amount, year, rows, plan });
    });
    return found;
}

// 한 번에 들어온 회비를 나누는 방법들. 첫 번째가 기본값이며, 그 달 회비만큼이면 하나뿐이다.
// 330,000원은 11개월분과 할인 연회비가 같은 금액이므로 화면에서 고를 수 있게 모두 돌려준다.
function feeSplitPlans(member, targetMonth, amount) {
    const single = { key: 'SINGLE', label: `${targetMonth} 한 달에 모두 표시`, rows: [{ ym: targetMonth, amount, discount: 0 }] };
    const year = Number(targetMonth.slice(0, 4));
    const years = [0, 1, 2].map(i => analyzeAnnualMemberStatus(member, year + i).months);
    const cells = years.flat();
    const from = Number(targetMonth.slice(5, 7)) - 1;
    const missing = getMissingFee(cells[from]);
    if (amount <= 0 || (missing > 0 && amount <= missing)) return [single];

    const plans = [];
    const add = (key, rows) => {
        if (!rows.length || plans.some(p => JSON.stringify(p.rows) === JSON.stringify(rows))) return;
        const range = rows.length > 1 ? `${rows[0].ym}~${rows[rows.length - 1].ym}` : rows[0].ym;
        plans.push({ key, rows, label: `${rows.length}개월로 나눠 표시 (${range})` });
    };
    add('FILL', splitFee(cells, amount));
    add('FROM', splitFee(cells.slice(from), amount));
    plans.push(single);

    const discount = getAnnualDiscount();
    const annual = discount > 0 ? years.slice(0, 2).findIndex(months =>
        months.every(c => getMissingFee(c) > 0 && c.paidSum === 0) &&
        amount === months.reduce((s, c) => s + c.requiredPerMonth, 0) - discount) : -1;
    if (annual >= 0) {
        // 올해 밀린 달이 있으면 내년 연회비로 보는 것은 두 번째 선택지로 둔다
        const first = annual === 0 || !years[0].some(c => getMissingFee(c) > 0);
        plans.splice(first ? 0 : 1, 0, {
            key: 'ANNUAL', rows: splitFee(years[annual], amount, discount),
            label: `${year + annual}년 연회비 완납 (12개월, ${discount.toLocaleString('ko-KR')}원 할인)`
        });
    }
    return plans;
}

function getFiscalStartMonth() {
    const m = parseInt(appState.settings?.fiscalStartMonth, 10);
    return (m >= 1 && m <= 12) ? m : 1;
}

function getCurrentFiscalYear() {
    const sm = getFiscalStartMonth();
    return CURRENT_MONTH >= sm ? CURRENT_YEAR : CURRENT_YEAR - 1;
}

function getFiscalYearOfYm(ym) {
    if (!ym || ym.length < 7) return getCurrentFiscalYear();
    const y = parseInt(ym.slice(0, 4), 10);
    const m = parseInt(ym.slice(5, 7), 10);
    const sm = getFiscalStartMonth();
    return m >= sm ? y : y - 1;
}

function getFiscalYearMonths(fiscalYear) {
    const sm = getFiscalStartMonth();
    const months = [];
    for (let i = 0; i < 12; i++) {
        const totalM = (sm - 1) + i;
        const y = fiscalYear + Math.floor(totalM / 12);
        const m = (totalM % 12) + 1;
        const ym = `${y}-${String(m).padStart(2, '0')}`;
        const label = sm === 1 ? `${m}월` : `${String(y).slice(2)}.${m}월`;
        months.push({ index: i, year: y, month: m, ym, label });
    }
    return months;
}

function getFiscalYearDateRange(fiscalYear) {
    const months = getFiscalYearMonths(fiscalYear);
    const first = months[0];
    const last = months[11];
    const lastDay = new Date(last.year, last.month, 0).getDate();
    const startDate = `${first.ym}-01`;
    const endDate = `${last.ym}-${String(lastDay).padStart(2, '0')}`;
    const sm = getFiscalStartMonth();
    const shortRange = `${String(first.year).slice(2)}.${String(first.month).padStart(2, '0')}~${String(last.year).slice(2)}.${String(last.month).padStart(2, '0')}`;
    const displayLabel = sm === 1 ? `${fiscalYear}년` : `${fiscalYear}회계 (${shortRange})`;
    const longLabel = sm === 1 ? `${fiscalYear}년` : `${fiscalYear}회계연도 (${first.ym}~${last.ym})`;
    return { startYm: first.ym, endYm: last.ym, startDate, endDate, shortRange, displayLabel, longLabel, months };
}

// 등록된 연도는 그 값을, 그 뒤 연도는 전년도 잔액을 이어받는다. 첫 연도보다 앞은 0이다.
function getCarryOverForYear(year) {
    const map = appState.settings.carryOverByYear || {};
    if (Object.hasOwn(map, year)) return Number(map[year]) || 0;
    const first = Object.keys(map).length ? Math.min(...Object.keys(map).map(Number)) : getFirstRecordYear();
    if (year < first) return 0;
    if (year === first) return Number(appState.settings.carryOverBalance) || 0;
    return computeYearlyFinancialSummary(year - 1).netBalance;
}

function getFirstRecordYear() {
    const dates = [
        ...appState.payments.map(p => p.payDate || `${p.targetMonth}-01`),
        ...appState.transactions.map(t => t.date || '')
    ].filter(Boolean);
    return dates.length ? getFiscalYearOfYm(dates.reduce((a, b) => (a < b ? a : b))) : getCurrentFiscalYear();
}

function computeYearlyFinancialSummary(targetYear = ledgerYear) {
    const range = getFiscalYearDateRange(targetYear);
    const carryOver = getCarryOverForYear(targetYear);

    const yearPayments = appState.payments.filter(p => {
        const dateKey = p.payDate || `${p.targetMonth}-01`;
        return dateKey >= range.startDate && dateKey <= range.endDate;
    });

    const totalFeeIncome = yearPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const crossYearFeeIncome = yearPayments
        .filter(p => p.targetMonth && (p.targetMonth < range.startYm || p.targetMonth > range.endYm))
        .reduce((s, p) => s + (Number(p.amount) || 0), 0);

    const totalExtraIncome = appState.transactions
        .filter(t => t.type === 'INCOME' && (t.date || '') >= range.startDate && (t.date || '') <= range.endDate)
        .reduce((s, t) => s + (Number(t.amount) || 0), 0);

    const totalExpense = appState.transactions
        .filter(t => t.type === 'EXPENSE' && (t.date || '') >= range.startDate && (t.date || '') <= range.endDate)
        .reduce((s, t) => s + (Number(t.amount) || 0), 0);

    const totalIncome = totalFeeIncome + totalExtraIncome;
    const netBalance = carryOver + totalIncome - totalExpense;
    return {
        year: targetYear,
        range,
        carryOver,
        totalFeeIncome,
        crossYearFeeIncome,
        totalExtraIncome,
        totalIncome,
        totalExpense,
        netBalance
    };
}

function computeOverallFinancialSummary() {
    return computeYearlyFinancialSummary(ledgerYear);
}

function getMaxEvaluatedMonth(year) {
    if (year < CURRENT_YEAR) return 12;
    if (year > CURRENT_YEAR) return 0;
    return CURRENT_MONTH;
}

let _paymentIndexRef = null;
let _paymentIndexLen = -1;
let _paymentIndexMap = new Map();
function getPaymentsForMemberMonth(memberId, ym) {
    const pays = appState.payments || [];
    if (_paymentIndexRef !== pays || _paymentIndexLen !== pays.length) {
        _paymentIndexMap = new Map();
        for (let i = 0; i < pays.length; i++) {
            const p = pays[i];
            const key = `${p.memberId}|${p.targetMonth}`;
            let arr = _paymentIndexMap.get(key);
            if (!arr) {
                arr = [];
                _paymentIndexMap.set(key, arr);
            }
            arr.push(p);
        }
        _paymentIndexRef = pays;
        _paymentIndexLen = pays.length;
    }
    return _paymentIndexMap.get(`${memberId}|${ym}`) || [];
}

function analyzeAnnualMemberStatus(member, year) {
    const fStatus = getMemberFeeStatus(member, year);
    const joinMonth = member.joinMonth || '';
    const maxEvalMonth = getMaxEvaluatedMonth(year);

    const months = [];
    let paidTotalAmount = 0;
    let unpaidTotalAmount = 0;
    let unpaidMonthsCount = 0;
    const unpaidMonthLabels = [];
    let paidMonthsCount = 0;

    // 하루에 여러 달치를 낸 입금은 입금한 달에 그 합계를 보여 준다
    const byPayDate = new Map();
    appState.payments.forEach(p => {
        if (p.memberId !== member.id || p.isDeferred || !Number(p.amount) || !String(p.payDate || '').startsWith(`${year}-`)) return;
        const day = byPayDate.get(p.payDate) || { sum: 0, months: new Set() };
        day.sum += Number(p.amount) || 0;
        day.months.add(p.targetMonth);
        byPayDate.set(p.payDate, day);
    });
    const lumpSums = {};
    byPayDate.forEach((day, date) => {
        if (day.months.size > 1) lumpSums[date.slice(0, 7)] = (lumpSums[date.slice(0, 7)] || 0) + day.sum;
    });

    for (let m = 1; m <= 12; m++) {
        const ym = `${year}-${String(m).padStart(2, '0')}`;
        const requiredPerMonth = fStatus === 'NORMAL' ? getRequiredFeeForMemberAndMonth(member, ym) : 0;
        const mPayments = getPaymentsForMemberMonth(member.id, ym);
        const paidSum = mPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
        const hasDeferred = mPayments.some(p => p.isDeferred === true);
        const latestPayDate = mPayments.filter(p => p.method !== FORCED_METHOD).map(p => p.payDate || '').sort().reverse()[0] || '';

        paidTotalAmount += paidSum;

        const mStatus = member.memberStatus || 'ACTIVE';
        const statusMonth = member.statusMonth || '';
        let status = 'FUTURE';
        if (joinMonth && ym < joinMonth && paidSum === 0 && !hasDeferred) {
            status = 'BEFORE_JOIN';
        } else if ((mStatus === 'WITHDRAWN' || mStatus === 'PAUSED') && (!statusMonth || ym >= statusMonth) && paidSum === 0 && !hasDeferred) {
            status = mStatus;
        } else if (fStatus === 'GRADUATED' || fStatus === 'HONORARY') {
            status = fStatus;
        } else if (fStatus === 'DEFERRED' || hasDeferred) {
            status = 'DEFERRED';
        } else if (paidSum >= requiredPerMonth && (requiredPerMonth > 0 || mPayments.some(p => p.discount > 0))) {
            status = 'PAID';
            paidMonthsCount++;
        } else if (paidSum > 0) {
            status = 'PARTIAL';
            if (m <= maxEvalMonth) {
                const missing = requiredPerMonth - paidSum;
                unpaidTotalAmount += missing;
                unpaidMonthsCount++;
                unpaidMonthLabels.push(`${m}월`);
            }
        } else if (m <= maxEvalMonth) {
            status = 'UNPAID';
            unpaidTotalAmount += requiredPerMonth;
            unpaidMonthsCount++;
            unpaidMonthLabels.push(`${m}월`);
        }

        months.push({
            month: m,
            colIndex: m,
            label: `${m}월`,
            ym,
            status,
            paidSum,
            requiredPerMonth,
            lumpSum: lumpSums[ym] || 0,
            forced: mPayments.some(p => p.method === FORCED_METHOD),
            latestPayDate
        });
    }

    // 가입 전·휴회인 달은 빼고, 내야 할 달을 모두 냈으면 완납이다
    const isAnnualPaid = fStatus === 'NORMAL' && paidMonthsCount > 0 && months.every(c => getMissingFee(c) === 0);
    return {
        months,
        paidTotalAmount,
        unpaidTotalAmount,
        unpaidMonthsCount,
        unpaidMonthLabels,
        isAnnualPaid
    };
}

// year까지 쌓인 입금전 금액. 기록을 시작하기 전의 해까지 밀린 것으로 세지 않도록 납부 기록이 처음 있는 해부터 더한다.
function getUnpaidWithCarry(member, year) {
    const first = Math.min(year, ...appState.payments.map(p => parseInt(p.targetMonth, 10)).filter(y => y > 0));
    const years = [];
    for (let y = first; y <= year; y++) {
        const st = analyzeAnnualMemberStatus(member, y);
        const months = st.months.filter(c => ['UNPAID', 'PARTIAL'].includes(c.status) && c.month <= getMaxEvaluatedMonth(y));
        if (months.length) years.push({ year: y, amount: st.unpaidTotalAmount, months });
    }
    const total = years.reduce((s, y) => s + y.amount, 0);
    const carried = years.filter(y => y.year < year).reduce((s, y) => s + y.amount, 0);
    return { carried, total, years };
}

// [1, 2, 3, 5] → '1~3월·5월'
function formatMonthRanges(months) {
    const runs = [];
    months.forEach(m => {
        const last = runs[runs.length - 1];
        if (last && last[1] === m - 1) last[1] = m;
        else runs.push([m, m]);
    });
    return runs.map(([a, b]) => (a === b ? `${a}월` : `${a}~${b}월`)).join('·');
}

const EXEMPT_LABELS = { BEFORE_JOIN: '가입전', WITHDRAWN: '탈퇴', PAUSED: '휴회', GRADUATED: '회비졸업', HONORARY: '명예', DEFERRED: '유예' };

// 미납 현황 한 줄. targetYm을 주면 그 달만, 아니면 year까지의 누적을 본다. withCarry가 false면 지난해까지의 이월분을 뺀다.
// 탈퇴·휴회 회원도 그 전에 밀린 회비가 있으면 미납으로 집계하고 statusLabel로 구분한다.
function analyzeUnpaid(member, year, targetYm = '', withCarry = true) {
    const statusLabel = EXEMPT_LABELS[member.memberStatus] || '';
    let exemptLabel, labels, amount, yms;
    if (targetYm) {
        const cell = analyzeAnnualMemberStatus(member, Number(targetYm.slice(0, 4))).months[Number(targetYm.slice(5, 7)) - 1];
        exemptLabel = EXEMPT_LABELS[cell.status] || '';
        amount = exemptLabel ? 0 : Math.max(0, cell.requiredPerMonth - cell.paidSum);
        labels = amount > 0 ? [targetYm] : [];
        yms = labels;
    } else {
        const years = getUnpaidWithCarry(member, year).years.filter(y => withCarry || y.year === year);
        amount = years.reduce((s, y) => s + y.amount, 0);
        yms = years.flatMap(y => y.months.map(c => c.ym));
        labels = years.every(y => y.year === year)
            ? years.flatMap(y => y.months.map(c => c.label))
            : years.map(y => `${y.year}년 ${formatMonthRanges(y.months.map(c => c.month))}`);
        exemptLabel = labels.length ? '' : statusLabel || EXEMPT_LABELS[getMemberFeeStatus(member, year)] || '';
    }
    return {
        member,
        statusLabel,
        isExempt: !!exemptLabel,
        exemptLabel,
        unpaidMonthsCount: yms.length,
        unpaidYms: yms,
        unpaidTotalAmount: amount,
        unpaidLabels: labels
    };
}
