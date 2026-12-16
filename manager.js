// 관리 화면의 로그인, 서버 동기화, 사진, 시스템 관리, 모바일 입력을 맡는다. 업무 화면은 manager.html에 있다.

const SESSION_KEY = 'ideale18_session';
let session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); // { role, token, expires }

const callApi = createApi(CONFIG.apiUrl, () => session && session.token);
const photos = createPhotos(callApi, 'ideale18-manager-photos');
const sync = Sync.createSync({
    api: callApi,
    state: appState,
    store: stateStore,
    onChange: showLatestState,
    onStatus: showSyncStatus,
    resolveConflicts: askConflict
});

const byId = id => document.getElementById(id);
const isMobileView = () => matchMedia('(max-width: 767px)').matches;
const isDialogOpen = () => !!document.querySelector('.fixed.inset-0:not(.hidden), dialog[open], .entry-sheet.open');

// ------------------------------------------------------------------ 로그인

function startApp() {
    labelCardTables();
    updateQuickAddButton();
    setInterval(refreshIfIdle, CONFIG.managerPollSeconds * 1000);
    document.addEventListener('visibilitychange', refreshIfIdle);
    window.addEventListener('online', refreshIfIdle);
    if (session && session.expires > Date.now()) enterApp();
    else showLogin();
}

function showLogin(message = '') {
    session = null;
    localStorage.removeItem(SESSION_KEY);
    photos.clear();
    isAdminAuthenticated = false;
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    byId('loginModal').classList.remove('hidden');
    byId('loginMessage').textContent = message;
    byId('loginCode').value = '';
    byId('loginCode').focus();
}

async function submitLogin(e) {
    e.preventDefault();
    const role = byId('loginAsManager').checked ? 'manager' : 'admin';
    const button = byId('loginSubmitBtn');
    button.disabled = true;
    byId('loginMessage').textContent = '';
    try {
        session = { role, ...await callApi('login', { role, code: byId('loginCode').value }) };
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        enterApp();
    } catch (err) {
        byId('loginMessage').textContent = err.message;
        byId('loginCode').select();
    } finally {
        button.disabled = false;
    }
}

function enterApp() {
    isAdminAuthenticated = true;
    byId('loginCode').value = '';
    byId('loginModal').classList.add('hidden');
    byId('roleLabel').textContent = session.role === 'admin' ? 'admin 로그아웃' : '회장 로그아웃';
    document.querySelectorAll('.sysadmin-only').forEach(el => el.classList.toggle('hidden', session.role !== 'admin'));
    showLatestState();
    sync.start();
}

function logout() {
    const leave = async () => {
        await sync.stop();
        localStorage.removeItem(SESSION_KEY);
        location.reload();
    };
    if (sync.hasPending()) {
        openConfirmModal('저장되지 않은 변경', '아직 서버에 저장하지 못한 변경이 있습니다. 지금 로그아웃하면 사라집니다. 그래도 로그아웃할까요?', leave);
    } else leave();
}

// ------------------------------------------------------------------ 동기화

// 서버에서 새 내용을 받았을 때. 입력 중인 선택값은 지우지 않는다.
function showLatestState() {
    const kept = ['txCategory', 'evCategory', 'evMemberSelect', 'memRole'].map(id => [byId(id), byId(id).value]);
    undoStack = []; // 다른 기기의 변경까지 되돌리지 않게 한다
    populateRoleSelect();
    populateMemberSelects();
    populateYearFilter();
    kept.forEach(([select, value]) => {
        if ([...select.options].some(option => option.value === value)) select.value = value;
    });
    refreshAllViews();
}

const SYNC_STATUS = {
    loading: ['불러오는 중', 'bg-sky-50 text-sky-700 border-sky-200'],
    saving: ['저장 중', 'bg-sky-50 text-sky-700 border-sky-200'],
    saved: ['저장됨', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
    retry: ['연결 안 됨', 'bg-amber-100 text-amber-800 border-amber-300'],
    login: ['로그인 필요', 'bg-amber-100 text-amber-800 border-amber-300'],
    error: ['저장 안 됨', 'bg-rose-600 text-white border-rose-600']
};
let syncStatus = '';
let syncMessage = '';

function showSyncStatus(status, message = '') {
    if (['retry', 'error'].includes(status) && status !== syncStatus) showToast(message, 'error');
    syncStatus = status;
    syncMessage = message;
    const [label, colors] = SYNC_STATUS[status];
    const time = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    byId('syncStatusText').textContent = status === 'saved' ? `${label} ${time}`
        : status === 'retry' && sync.hasPending() ? `${label} · 저장 대기` : label;
    const button = byId('syncStatusBtn');
    button.className = button.className.replace(/\b(bg|text|border)-(slate|sky|emerald|amber|rose|white)\S*/g, '').trim() + ' ' + colors;
    if (status === 'saved') prefetchPhotos();
    if (status === 'login') showLogin('로그인 시간이 끝났습니다. 다시 로그인하면 이어서 저장합니다.');
}

function onSyncStatusClick() {
    if (syncStatus !== 'error') {
        sync.refresh();
        return;
    }
    openConfirmModal('저장하지 못한 변경', `${syncMessage} 저장되지 않은 변경을 버리고 서버의 최신 내용으로 되돌릴까요?`, () => sync.discard());
}

let refreshing = false;
async function refreshIfIdle() {
    if (refreshing || !session || document.hidden || syncStatus === 'error' || isDialogOpen()) return;
    refreshing = true;
    await sync.refresh();
    refreshing = false;
}

function describeRow({ table, id, record }) {
    const row = record || appState[table]?.find(item => item.id === id) || {};
    const name = memberId => getMemberById(memberId)?.name || '';
    switch (table) {
        case 'members': return `회원 ${row.name || ''}`;
        case 'payments': return `${name(row.memberId)} ${row.targetMonth || ''} 회비`;
        case 'transactions': return `장부 ${row.date || ''} ${row.description || ''}`;
        case 'events': return `경조사 ${row.date || ''} ${row.memberName || ''}`;
        case 'meetings': return `모임 ${row.date || ''} ${row.place || ''}`;
        default: return id === 'rules' ? '회칙' : '모임 설정';
    }
}

function askConflict(conflicts) {
    const dialog = byId('conflictDialog');
    byId('conflictList').innerHTML = [...new Set(conflicts.map(describeRow))].map(text => `<li>${escapeHtml(text)}</li>`).join('');
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => {
        dialog.oncancel = e => e.preventDefault(); // Esc로 내 수정이 사라지지 않게 한다
        dialog.onclose = () => resolve(dialog.returnValue === 'mine');
    });
}

// ------------------------------------------------------------------ 회칙

function openRules() {
    if (!requireAdminPermission('회칙 수정')) return;
    byId('rulesText').value = appState.settings.rules || '';
    byId('rulesMessage').textContent = '';
    previewRules();
    byId('rulesDialog').showModal();
    byId('rulesDialog').oncancel = e => { // Esc
        e.preventDefault();
        closeRules();
    };
}

function previewRules() {
    const box = byId('rulesPreview');
    const top = box.scrollTop;
    box.innerHTML = rulesHtml(byId('rulesText').value) || '<p class="text-slate-500">내용이 없습니다.</p>';
    box.querySelectorAll('details').forEach(el => { el.open = true; });
    box.scrollTop = top;
}

function closeRules() {
    const changed = byId('rulesText').value !== (appState.settings.rules || '');
    if (!changed || confirm('저장하지 않은 회칙 수정 내용이 있습니다. 버리고 닫을까요?')) byId('rulesDialog').close();
}

// docx는 압축 파일이다. 엑셀에 쓰는 XLSX의 압축 풀기를 함께 쓴다.
async function importRules(file) {
    if (!file) return;
    byId('rulesMessage').textContent = '';
    try {
        const entry = XLSX.CFB.find(XLSX.CFB.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' }), '/word/document.xml');
        const text = docxToRules(new TextDecoder().decode(new Uint8Array(entry.content)));
        if (!text) throw new Error('글이 없음');
        if (byId('rulesText').value.trim() && !confirm('지금 글을 지우고 불러온 회칙으로 바꿀까요?')) return;
        byId('rulesText').value = text;
        previewRules();
    } catch (err) {
        console.error(err);
        byId('rulesMessage').textContent = '파일을 읽지 못했습니다. 워드에서 .docx로 저장한 파일인지 확인해 주세요.';
    }
}

// 회칙 창 어디에 놓아도 불러온다. 글자를 끌어 옮기는 것은 입력칸의 원래 동작에 맡긴다.
function dragRules(e) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); // 브라우저가 파일을 열면 고치던 글이 사라진다
    const inside = e.type === 'dragover' || (e.type === 'dragleave' && byId('rulesDialog').contains(e.relatedTarget));
    byId('rulesDialog').classList.toggle('dropping', inside);
    if (e.type === 'drop') importRules(e.dataTransfer.files[0]);
}

function saveRules(e) {
    e.preventDefault();
    const text = byId('rulesText').value.trim();
    const problem = sync.isOutdated() ? '저장하려면 구글 서버 코드(Code.gs)를 먼저 새 버전으로 배포해 주세요.'
        : JSON.stringify(text).length > RULES_MAX ? '회칙이 너무 깁니다. 4만 자보다 짧게 줄여 주세요.' : '';
    byId('rulesMessage').textContent = problem;
    if (problem) return;
    if (!text && appState.settings.rules && !confirm('회칙을 모두 지울까요? 회원 화면에서도 사라집니다.')) return;
    pushUndoSnapshot('회칙 수정');
    appState.settings.rules = text;
    saveStateToStorage();
    byId('rulesDialog').close();
    showToast('회칙을 저장했습니다.', 'success');
}

// ------------------------------------------------------------------ 사진

// 사진을 저용량으로 바꾼 data URL. 실패하면 알리고 빈 문자열을 준다.
async function readPhoto(file) {
    byId('photoBusy').classList.remove('hidden');
    await new Promise(resolve => setTimeout(resolve, 50)); // 변환이 화면을 멈추기 전에 안내부터 보이게 한다
    try {
        const { mime, base64 } = await shrinkImage(file);
        return `data:${mime};base64,${base64}`;
    } catch (err) {
        showToast(err.message, 'error');
        return '';
    } finally {
        byId('photoBusy').classList.add('hidden');
    }
}

// 붙여넣은 사진을 파일로 고른 것처럼 넘겨, 줄이기와 장수 제한을 파일 선택과 똑같이 거치게 한다.
function attachPhotos(input, files) {
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
}

// 지금 보이는 사진 칸. 창이 열려 있으면 그 창 안에서만 찾는다.
function visiblePhotoInput() {
    const dialogs = [...document.querySelectorAll('.fixed.inset-0:not(.hidden), dialog[open]')];
    return [...document.querySelectorAll('input[type="file"][accept="image/*"]')].find(input =>
        input.closest('label')?.getClientRects().length && (!dialogs.length || dialogs.some(dialog => dialog.contains(input))));
}

document.addEventListener('paste', e => {
    if (!byId('bankAutoMatchModal').classList.contains('hidden')) return; // 통장 인식 창은 manager.html에서 따로 받는다
    const files = [...(e.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
    if (!files.length) return;
    // 엑셀처럼 글과 그림이 함께 복사되면 입력칸에는 글을 넣는다
    if (e.clipboardData.getData('text/plain').trim() && e.target.closest?.('textarea, input')) return;
    e.preventDefault();
    const input = visiblePhotoInput();
    if (input) attachPhotos(input, files);
    else showToast('장부·경조사·모임의 등록 창이나 수정 창을 연 뒤 붙여넣어 주세요.', 'info');
});

// 붙여넣기 버튼. 휴대폰처럼 Ctrl+V가 없는 기기에서 쓴다.
async function pastePhoto(inputId) {
    try {
        const files = [];
        for (const item of await navigator.clipboard.read()) {
            const type = item.types.find(t => t.startsWith('image/'));
            if (type) files.push(new File([await item.getType(type)], '붙여넣은 사진', { type }));
        }
        if (files.length) attachPhotos(byId(inputId), files);
        else showToast('복사한 사진이 없습니다. 사진을 먼저 복사해 주세요.', 'info');
    } catch (err) {
        showToast('브라우저가 붙여넣기를 막았습니다. Ctrl+V를 누르거나 사진을 선택해 주세요.', 'error');
    }
}

const photoUrl = ref => (ref.startsWith(Sync.PHOTO) ? photos.load(ref.slice(Sync.PHOTO.length)) : Promise.resolve(ref));

function prefetchPhotos() {
    const records = [...appState.transactions, ...appState.events, ...appState.meetings].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    photos.prefetch(records.flatMap(record => record.receiptImages || []).filter(ref => ref.startsWith(Sync.PHOTO)).map(ref => ref.slice(Sync.PHOTO.length)));
}

// <img src="photo:…">는 브라우저가 열 수 없어 오류가 난다. 그때 서버에서 받아 채운다.
document.addEventListener('error', e => {
    const img = e.target;
    const ref = img.tagName === 'IMG' ? img.getAttribute('src') : '';
    if (!ref || !ref.startsWith(Sync.PHOTO)) return;
    photoUrl(ref).then(url => {
        if (img.getAttribute('src') === ref) img.src = url;
    }, () => showToast('사진을 불러오지 못했습니다.', 'error'));
}, true);

// 내려받은 사진은 카톡 등 어디서나 열리도록 JPG로 바꿔 준다.
async function downloadPhoto(ref, filename) {
    try {
        const img = new Image();
        img.src = await photoUrl(ref);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        const link = document.createElement('a');
        link.href = canvas.toDataURL('image/jpeg', 0.9);
        link.download = filename;
        link.click();
    } catch (err) {
        showToast('사진을 저장하지 못했습니다.', 'error');
    }
}

document.addEventListener('click', e => {
    const link = e.target.closest('a[download]');
    const href = link && link.getAttribute('href');
    if (!href || !(href.startsWith(Sync.PHOTO) || href.startsWith('data:image/'))) return;
    e.preventDefault();
    downloadPhoto(href, link.download);
});

// ------------------------------------------------------------------ 시스템 관리 (admin)

const AUDIT_LABELS = {
    manager: '회장', admin: 'admin', upsert: '저장', delete: '삭제', setCode: '비밀번호 변경',
    members: '회원', payments: '회비', transactions: '장부', events: '경조사', meetings: '모임', settings: '설정'
};

async function openSystemDialog() {
    byId('systemDialog').showModal();
    byId('auditBody').innerHTML = '<tr><td colspan="5" class="p-3">불러오는 중…</td></tr>';
    try {
        const rows = await callApi('auditLog');
        byId('auditBody').innerHTML = rows.map(row => {
            const cells = [new Date(row.at).toLocaleString('ko-KR'), ...[row.role, row.action, row.table].map(v => AUDIT_LABELS[v] || v), row.id];
            return `<tr class="border-t border-slate-100">${cells.map(cell => `<td class="p-2 whitespace-nowrap">${escapeHtml(cell)}</td>`).join('')}</tr>`;
        }).join('') || '<tr><td colspan="5" class="p-3">아직 변경 이력이 없습니다.</td></tr>';
    } catch (err) {
        byId('auditBody').innerHTML = `<tr><td colspan="5" class="p-3 text-rose-600">${escapeHtml(err.message)}</td></tr>`;
    }
}

async function submitNewCode(e) {
    e.preventDefault();
    const form = e.target;
    const role = byId('codeRole').value;
    const code = byId('newCode').value;
    if (code !== byId('newCodeAgain').value) {
        showToast('두 번 입력한 비밀번호가 서로 다릅니다.', 'error');
        return;
    }
    try {
        await callApi('setCode', { role, code });
    } catch (err) {
        showToast(err.message, 'error');
        return;
    }
    form.reset();
    if (role === session.role) showLogin('비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.');
    else {
        showToast('비밀번호를 바꿨습니다.', 'success');
        openSystemDialog();
    }
}

// ------------------------------------------------------------------ 모바일

// 좁은 화면에서는 표의 각 칸이 카드 한 줄이 되므로 열 제목을 칸에 적어 둔다(manager.css).
function labelCardTables() {
    document.querySelectorAll('.card-table').forEach(table => {
        const label = () => {
            const titles = [...table.tHead.rows[0].cells].map(th => th.textContent.trim());
            [...table.tBodies[0].rows].forEach(row => {
                let column = 0;
                [...row.cells].forEach(cell => {
                    cell.dataset.label = cell.colSpan > 1 ? '' : titles[column] || '';
                    cell.toggleAttribute('data-empty', cell.textContent.trim() === '-');
                    column += cell.colSpan;
                });
            });
        };
        new MutationObserver(label).observe(table.tBodies[0], { childList: true });
        label();
    });
}

// + 버튼이 여는 입력 창. 현황·미납 탭에서는 입금 등록을 연다.
const ENTRY_BY_TAB = { annual: 'payments', unpaid: 'payments', payments: 'payments', ledger: 'ledger', events: 'events', members: 'members' };

function updateQuickAddButton() {
    byId('quickAddBtn').classList.toggle('hidden', !ENTRY_BY_TAB[activeTab]);
}

function openEntrySheet() {
    const tab = ENTRY_BY_TAB[activeTab];
    if (tab !== activeTab) switchTab(tab);
    byId(`entry-${tab}`).classList.add('open');
    document.body.classList.add('sheet-open');
}

function closeEntrySheet() {
    document.querySelectorAll('.entry-sheet.open').forEach(el => el.classList.remove('open'));
    document.body.classList.remove('sheet-open');
}

document.addEventListener('submit', e => {
    if (e.target.closest('.entry-sheet')) closeEntrySheet();
});
document.addEventListener('click', e => {
    if (e.target === document.body) closeEntrySheet(); // 어두운 배경을 누르면 닫는다
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeEntrySheet();
});
