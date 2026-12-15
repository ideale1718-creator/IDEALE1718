// 서버 호출. 관리 화면과 회원 화면이 함께 쓴다.
function createApi(url, getToken) {
    return async function call(action, body) {
        let reply;
        try {
            // 문자열 본문은 text/plain으로 가므로 Apps Script가 처리하지 못하는 사전 요청이 생기지 않는다.
            const res = await fetch(url, {
                method: 'POST',
                body: JSON.stringify({ action, token: getToken(), ...body }),
                signal: AbortSignal.timeout(60000)
            });
            reply = await res.json();
        } catch (err) {
            throw Object.assign(new Error('서버에 연결하지 못했습니다.'), { code: 'NETWORK' });
        }
        if (!reply.ok) throw Object.assign(new Error(reply.message), { code: reply.code });
        return reply.data;
    };
}

// 사진 받기. 서버가 한 번 답하는 데 2초쯤 걸리므로 동시에 받고, 최근 사진은 미리 받아 이 기기에 보관한다.
// 사진은 id가 같으면 내용도 같아 다시 받을 필요가 없다. 로그아웃하면 clear()로 지운다.
function createPhotos(callApi, cacheName) {
    let loaded = new Map(); // id → data URL을 주는 Promise
    const openStore = () => (globalThis.caches ? caches.open(cacheName).catch(() => null) : null);

    async function download(id, mine) {
        const key = `/photo/${encodeURIComponent(id)}`;
        const store = await openStore();
        const hit = store && await store.match(key).catch(() => null);
        if (hit) return hit.text();
        const { mime, base64 } = await callApi('receipt', { id });
        const url = `data:${mime};base64,${base64}`;
        if (store && mine === loaded) store.put(key, new Response(url)).catch(() => {}); // 받는 사이 로그아웃했으면 남기지 않는다
        return url;
    }

    function load(id) {
        const mine = loaded;
        if (!mine.has(id)) {
            const request = download(id, mine);
            mine.set(id, request);
            request.catch(() => mine.delete(id));
        }
        return mine.get(id);
    }

    return {
        load,
        // 앞의 30장을 세 장씩 받는다. 실패하면 멈추고, 사진을 열 때 다시 받는다.
        prefetch(ids) {
            if (globalThis.navigator?.connection?.saveData) return;
            const mine = loaded;
            const waiting = [...new Set(ids)].slice(0, 30).filter(id => !mine.has(id));
            const next = async () => {
                while (waiting.length && mine === loaded) await load(waiting.shift());
            };
            for (let i = 0; i < 3; i++) next().catch(() => { waiting.length = 0; });
        },
        clear() {
            loaded = new Map();
            if (globalThis.caches) caches.delete(cacheName).catch(() => {});
        }
    };
}
