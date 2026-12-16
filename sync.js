// 관리 화면의 상태(appState)를 서버와 맞춘다.
// 마지막으로 서버와 일치했던 내용(base)과 비교해 바뀐 행만 보내므로, 화면 코드는 상태만 고치고 save()를 부르면 된다.
(function (root) {
  // 필드 형식은 server/Code.gs의 TABLES와 같아야 한다. 목록은 첫 값이 기본값.
  const TABLES = {
    members: {
      name: 'str', role: 'str', phone: 'str', address: 'str', joinMonth: 'str', monthlyFee: 'int',
      feeStatus: ['NORMAL', 'DEFERRED', 'GRADUATED', 'HONORARY'], graduatedYear: 'int?',
      memberStatus: ['ACTIVE', 'PAUSED', 'WITHDRAWN'], statusMonth: 'str', aliases: 'str', note: 'str', sortOrder: 'int',
      feeFrom: 'str'
    },
    payments: {
      memberId: 'str', targetMonth: 'str', payDate: 'str', amount: 'int', isDeferred: 'bool',
      method: 'str', memo: 'str', receiptIds: 'photos', discount: 'int'
    },
    transactions: {
      type: ['INCOME', 'EXPENSE'], date: 'str', category: 'str', amount: 'int', description: 'str', receiptIds: 'photos'
    },
    events: {
      linkedTxId: 'str', type: 'str', memberId: 'str', memberName: 'str', category: 'str', date: 'str',
      amount: 'int', note: 'str', receiptIds: 'photos'
    },
    meetings: {
      linkedTxId: 'str', date: 'str', place: 'str', attendeeIds: 'list', attendeeNames: 'list', guestCount: 'int',
      totalPeople: 'int', amount: 'int', memo: 'str', receiptIds: 'photos', minutes: 'str'
    }
  };
  const SETTINGS = [
    'clubName', 'fiscalStartMonth', 'defaultMonthlyFee', 'feeEffectiveFrom', 'prevMonthlyFee', 'annualDiscount',
    'carryOverBalance', 'carryOverByYear', 'bankName', 'accountNumber', 'accountHolder', 'presidentName', 'rules',
    'customRoles', 'customEventCategories', 'customExpenseCategories', 'customIncomeCategories'
  ];
  const PHOTO = 'photo:'; // 서버에 저장된 사진은 'photo:<id>', 아직 올리지 않은 사진은 'data:…'로 둔다
  const RETRY_MS = 15000;
  const TEMPORARY = ['NETWORK', 'BUSY', 'SERVER_ERROR', 'LOCKED'];

  // -------------------------------------------------------------- 변환

  function photosOf(record) {
    if (Array.isArray(record.receiptImages) && record.receiptImages.length) return record.receiptImages;
    return record.receiptImage ? [record.receiptImage] : [];
  }

  function toData(table, record) {
    const out = {};
    Object.entries(TABLES[table]).forEach(([name, type]) => {
      const value = record[name];
      if (Array.isArray(type)) out[name] = type.includes(value) ? value : type[0];
      else if (type === 'int') out[name] = Number(value) || 0;
      else if (type === 'int?') out[name] = Number(value) || null;
      else if (type === 'bool') out[name] = value === true;
      else if (type === 'list') out[name] = (value || []).map(String);
      else if (type === 'photos') out[name] = photosOf(record).map(ref => (ref.startsWith(PHOTO) ? ref.slice(PHOTO.length) : ref));
      else out[name] = String(value ?? '');
    });
    return out;
  }

  function toRecord(table, row) {
    const record = { id: row.id };
    Object.keys(TABLES[table]).forEach(name => { record[name] = row[name]; });
    if ('receiptIds' in record) {
      record.receiptImages = record.receiptIds.map(id => PHOTO + id);
      record.receiptImage = record.receiptImages[0] || '';
      delete record.receiptIds;
    }
    return record;
  }

  // 순서가 바뀐 회원에게만 새 번호를 주어 불필요한 저장을 줄인다.
  function numberMembers(members) {
    let last = -1;
    members.forEach(member => {
      if (!(member.sortOrder > last)) member.sortOrder = last + 1;
      last = member.sortOrder;
    });
  }

  function rowsOf(state) {
    numberMembers(state.members);
    const rows = new Map();
    const add = (table, id, data, record) => rows.set(`${table}/${id}`, { table, id, data, json: JSON.stringify(data), record });
    Object.keys(TABLES).forEach(table => state[table].forEach(record => add(table, record.id, toData(table, record), record)));
    SETTINGS.forEach(id => {
      if (state.settings[id] !== undefined) add('settings', id, { value: state.settings[id] });
    });
    return rows;
  }

  // 서버에 없고 기본값 그대로인 설정은 보내지 않는다. 새 기기의 기본값이 저장된 설정과 충돌하지 않게 한다.
  function diff(state, base, defaults) {
    const rows = rowsOf(state);
    const ops = [];
    rows.forEach((row, key) => {
      const old = base.get(key) || (row.table === 'settings' && row.json === JSON.stringify({ value: defaults[row.id] }) && { json: row.json });
      if (!old || old.json !== row.json) ops.push({ ...row, key, type: 'upsert', baseRev: old ? old.rev : 0 });
    });
    base.forEach((old, key) => {
      const [table, id] = key.split('/');
      if (!rows.has(key) && table !== 'settings') ops.push({ key, table, id, type: 'delete', baseRev: old.rev });
    });
    return ops;
  }

  function apply(state, op) {
    if (op.table === 'settings') {
      state.settings[op.id] = op.data.value;
      return;
    }
    const list = state[op.table];
    const index = list.findIndex(record => record.id === op.id);
    if (op.type === 'delete') {
      if (index >= 0) list.splice(index, 1);
    } else if (index >= 0) list[index] = op.record;
    else list.push(op.record);
  }

  // 서버의 최신 내용 위에 아직 저장하지 못한 변경을 다시 얹는다. 같은 행을 다른 기기가 고쳤으면 얹지 않고 돌려준다.
  function rebase(state, base, snapshot, defaults) {
    const pending = diff(state, base, defaults);
    const nextBase = new Map();
    Object.keys(TABLES).forEach(table => {
      state[table] = snapshot[table].map(row => {
        const record = toRecord(table, row);
        nextBase.set(`${table}/${row.id}`, { rev: row.rev, json: JSON.stringify(toData(table, record)) });
        return record;
      });
    });
    snapshot.settings.forEach(row => {
      state.settings[row.id] = row.value;
      nextBase.set(`settings/${row.id}`, { rev: row.rev, json: JSON.stringify({ value: row.value }) });
    });
    const conflicts = pending.filter(op => {
      const now = nextBase.get(op.key);
      if (op.type === 'upsert' ? now && now.json === op.json : !now) return false; // 이미 같은 내용
      if ((now ? now.rev : 0) !== op.baseRev) return true;
      apply(state, op);
      return false;
    });
    sortMembers(state);
    return { base: nextBase, conflicts };
  }

  function sortMembers(state) {
    state.members.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  // 기존 앱의 백업에서 예시 값, 비밀번호, 없앤 총무 항목을 걷어낸다.
  function cleanBackup(backup) {
    const list = table => (Array.isArray(backup[table]) ? backup[table] : []);
    const settings = {};
    SETTINGS.forEach(key => {
      if (backup.settings && backup.settings[key] !== undefined) settings[key] = backup.settings[key];
    });
    if (settings.accountNumber === '3333-01-9876543') settings.bankName = settings.accountNumber = settings.accountHolder = '';
    if (Array.isArray(settings.customRoles)) settings.customRoles = settings.customRoles.filter(role => role !== '총무');
    return {
      settings,
      members: list('members'),
      // 기존 앱은 입금일이 없으면 대상 월 1일로 계산했다.
      payments: list('payments').map(pay => ({ ...pay, payDate: pay.payDate || `${pay.targetMonth}-01` })),
      transactions: list('transactions'),
      events: list('events'),
      meetings: list('meetings')
    };
  }

  // -------------------------------------------------------------- 동기화

  // options: { api, state, store: { load, save, clear }, onChange, onStatus(status, message), resolveConflicts(conflicts) → 내 내용으로 저장하면 true(Promise 가능) }
  // status: loading 불러오는 중, saved 저장됨, saving 저장 중, retry 저장 대기, login 로그인 필요, error 서버가 거절함
  function createSync({ api, state, store, onChange, onStatus, resolveConflicts }) {
    const defaults = JSON.parse(JSON.stringify(state.settings));
    let base = new Map();
    let rev = 0;
    let stopped = false;
    let outdated = false; // 서버 코드가 옛 버전이라 저장하지 못하는 칸이 있다
    let chain = Promise.resolve();
    let timer = null;
    const uploaded = new Map(); // 되돌리기로 돌아온 사진을 다시 올리지 않기 위한 기록

    // 저장과 불러오기가 겹치지 않도록 한 줄로 세운다.
    const queue = work => (chain = chain.then(work, work));

    const remember = () => !stopped && store.save({
      state: Object.fromEntries([...Object.keys(TABLES), 'settings'].map(key => [key, state[key]])),
      base: [...base],
      rev
    });

    function fail(err) {
      clearTimeout(timer);
      if (TEMPORARY.includes(err.code)) {
        timer = setTimeout(save, RETRY_MS);
        onStatus('retry', err.message);
      } else if (err.code === 'UNAUTHORIZED') onStatus('login', err.message);
      else {
        if (!err.code) console.error(err);
        onStatus('error', err.message);
      }
    }

    async function pull() {
      const snapshot = await api('fullSnapshot');
      outdated = Object.keys(TABLES).some(table => Object.keys(TABLES[table]).some(name => !snapshot.fields?.[table]?.includes(name)))
        || !SETTINGS.every(id => (snapshot.settingIds || []).includes(id));
      const result = rebase(state, base, snapshot, defaults);
      base = result.base;
      rev = snapshot.rev;
      if (result.conflicts.length && await resolveConflicts(result.conflicts)) {
        result.conflicts.forEach(op => apply(state, op));
        sortMembers(state);
      }
      await remember();
      onChange();
    }

    async function uploadPhotos(ops) {
      for (const op of ops) {
        if (!op.record || !op.data.receiptIds) continue;
        const refs = [];
        for (const ref of photosOf(op.record)) {
          if (ref.startsWith('data:') && !uploaded.has(ref)) {
            const [, mime, bank, base64] = /^data:([^;,]+)(;kind=bank)?;base64,(.*)$/s.exec(ref) || [];
            const { id } = await api('uploadReceipt', { mime, base64, kind: bank || op.table === 'payments' ? 'bank' : undefined });
            uploaded.set(ref, PHOTO + id);
          }
          refs.push(uploaded.get(ref) || ref);
        }
        op.record.receiptImages = refs;
        op.record.receiptImage = refs[0] || '';
      }
    }

    async function push() {
      clearTimeout(timer);
      for (let conflicts = 0; ;) {
        if (!diff(state, base, defaults).length) break;
        onStatus('saving');
        await uploadPhotos(diff(state, base, defaults));
        // 사진을 올리는 동안 더 바뀌었을 수 있어 다시 비교한다. 새 사진이 생겼으면 그것부터 올린다.
        const ops = diff(state, base, defaults);
        if (ops.some(op => op.data && (op.data.receiptIds || []).some(id => id.startsWith('data:')))) continue;
        if (!ops.length) break;
        let result;
        try {
          result = await api('commit', { ops: ops.map(({ table, type, id, baseRev, data }) => ({ table, type, id, baseRev, data })) });
        } catch (err) {
          if (err.code !== 'CONFLICT' || ++conflicts > 5) throw err;
          await pull();
          continue;
        }
        ops.forEach((op, i) => {
          if (op.type === 'delete') base.delete(op.key);
          else base.set(op.key, { rev: result.revs[i].rev, json: op.json });
        });
        // 그사이 다른 기기의 저장이 끼어 있으면 번호를 올리지 않아 다음 확인 때 받아 오게 한다.
        if (result.rev === rev + 1) rev = result.rev;
        await remember();
      }
      onStatus('saved');
    }

    function save() {
      remember(); // 전송 전에 창이 닫혀도 이 기기에 남는다
      return queue(() => push().catch(fail));
    }

    return {
      save,
      isOutdated: () => outdated,
      hasPending: () => diff(state, base, defaults).length > 0,
      // 로그인 직후: 이 기기에 남은 변경을 되살리고 서버와 맞춘다.
      start: () => queue(async () => {
        onStatus('loading');
        try {
          if (!base.size) {
            const cached = await store.load();
            if (cached) {
              Object.assign(state, cached.state, { settings: { ...state.settings, ...cached.state.settings } });
              base = new Map(cached.base);
              rev = cached.rev;
              onChange();
            }
          }
          await pull();
          await push();
        } catch (err) {
          fail(err);
        }
      }),
      refresh: () => queue(async () => {
        try {
          if ((await api('rev')).rev !== rev) await pull();
          await push();
        } catch (err) {
          fail(err);
        }
      }),
      // 서버가 거절한 변경을 버리고 서버 내용으로 되돌린다.
      discard: () => queue(async () => {
        try {
          const snapshot = await api('fullSnapshot');
          base = new Map();
          Object.keys(TABLES).forEach(table => { state[table] = []; });
          state.settings = { ...state.settings, ...JSON.parse(JSON.stringify(defaults)) };
          base = rebase(state, base, snapshot, defaults).base;
          rev = snapshot.rev;
          await remember();
          onChange();
          onStatus('saved');
        } catch (err) {
          fail(err);
        }
      }),
      stop: () => {
        stopped = true;
        clearTimeout(timer);
        return store.clear();
      }
    };
  }

  const api = { createSync, cleanBackup, PHOTO };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Sync = api;
})(this);
