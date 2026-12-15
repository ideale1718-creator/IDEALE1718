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
