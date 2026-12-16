// 화면은 사용자를 돕는 역할만 합니다. 모든 규칙(권한·상태·수량)은 서버가 최종 검사합니다.
const $view = document.getElementById('view');
const $nav = document.getElementById('nav');
const $notice = document.getElementById('notice');

const STATUS_LABEL = { RECRUITING: '모집 중', CLOSED: '모집 성공·입금 대기', COMPLETED: '완료', FAILED: '모집 실패', CANCELLED: '취소됨', JOINED: '참여 중', EXPIRED: '마감 시각 지남' };
const ACTION_LABEL = { CREATE: '등록', UPDATE: '수정', JOIN: '참여', CHANGE_QTY: '수량 변경', LEAVE: '참여 취소', CLOSE: '마감(정산 확정)', FAIL: '마감(실패)', CONFIRM_PAYMENT: '입금 확인', COMPLETE: '완료', CANCEL: '모집 취소' };

// 새로고침해도 이 탭에서는 로그인 유지 (탭을 닫으면 사라짐)
let session = JSON.parse(sessionStorage.getItem('session') || 'null');
const setSession = s => { session = s; s ? sessionStorage.setItem('session', JSON.stringify(s)) : sessionStorage.removeItem('session'); };

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => `${Number(n).toLocaleString('ko-KR')}원`;
const when = iso => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const toLocalInput = iso => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const COUNTRY = { JP: '🇯🇵 일본', US: '🇺🇸 미국', CN: '🇨🇳 중국', UK: '🇬🇧 영국', EU: '🇪🇺 유럽', OTHER: '🌐 기타' };
const DEFAULT_LIMIT = c => (c === 'US' ? 270000 : 200000);
const taxTag = gb => gb.taxMode === 'ALLOW_TAXED' ? '<span class="badge EXPIRED">관세 감수</span>' : '<span class="badge">면세 한도 내</span>';
const badge = s => `<span class="badge ${s}">${STATUS_LABEL[s] ?? s}</span>`;

function notify(message, isError = false) {
  $notice.textContent = message;
  $notice.className = `notice${isError ? ' error' : ''}`;
  clearTimeout(notify.t);
  notify.t = setTimeout(() => $notice.classList.add('hidden'), 5000);
}

async function api(method, path, body) {
  const headers = {};
  if (session) headers.Authorization = `Bearer ${session.accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && session) { setSession(null); renderNav(); }
  if (!res.ok) throw Object.assign(new Error(data?.message || `요청 실패 (${res.status})`), { status: res.status, code: data?.code });
  return data;
}

function renderNav() {
  $nav.innerHTML = session
    ? `<a href="#/">공동구매</a><a href="#/me">내 참여</a><a href="#/hosting">내가 연 공동구매</a><a href="#/new">+ 새 공동구매</a>
       <span class="muted">${esc(session.user.name)}님 (${session.user.role === 'ADMIN' ? '관리자' : '회원'})</span>
       <button class="secondary" id="logout">로그아웃</button>`
    : `<a href="#/">공동구매</a><a href="#/login">로그인</a><a href="#/signup">회원가입</a>`;
  document.getElementById('logout')?.addEventListener('click', () => { setSession(null); renderNav(); location.hash = '#/'; notify('로그아웃했습니다.'); });
}

function progress(gb) {
  const pct = Math.min(100, (gb.joinedQty / gb.maxQty) * 100);
  const target = (gb.targetQty / gb.maxQty) * 100;
  return `<div class="bar"><span style="width:${pct}%"></span><i style="left:${target}%"></i></div>
    <div class="muted">${gb.joinedQty}개 참여 · 목표 ${gb.targetQty}개 · 최대 ${gb.maxQty}개</div>`;
}
const statusOf = gb => gb.status === 'RECRUITING' && gb.deadlinePassed ? 'EXPIRED' : gb.status;

// ---------- 화면들 ----------
const views = {
  async list(_p, query) {
    // 검색 조건은 주소(#/?q=..&country=..)에 담아 새로고침·뒤로가기에도 유지 (9주차 검색 화면)
    const f = { q: query.get('q') || '', country: query.get('country') || '', taxMode: query.get('taxMode') || '', status: query.get('status') || '' };
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const reqId = ++views.listReq;                                       // 10주차: 최신 요청 결과만 반영
    const items = await api('GET', `/api/group-buys${qs ? `?${qs}` : ''}`);
    if (reqId !== views.listReq) return;
    const link = patch => `#/?${new URLSearchParams(Object.entries({ ...f, ...patch }).filter(([, v]) => v))}`;
    const tabs = ['', 'RECRUITING', 'CLOSED', 'COMPLETED', 'FAILED', 'CANCELLED']
      .map(s => `<a href="${link({ status: s })}" class="${s === f.status ? 'on' : ''}">${s ? STATUS_LABEL[s] : '전체'}</a>`).join('');
    const opt = (map, cur) => Object.entries(map).map(([v, n]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${n}</option>`).join('');
    $view.innerHTML = `<h1>공동구매 목록</h1>
      <form id="search" class="row" style="max-width:none;margin-bottom:12px">
        <input name="q" placeholder="상품명·설명 검색 (예: 인형, 키링)" value="${esc(f.q)}" maxlength="50" style="flex:1;min-width:200px">
        <select name="country"><option value="">모든 국가</option>${opt(COUNTRY, f.country)}</select>
        <select name="taxMode"><option value="">모든 관세 방식</option>${opt({ DUTY_FREE_ONLY: '면세 한도 내', ALLOW_TAXED: '관세 감수' }, f.taxMode)}</select>
        <button>검색</button>${qs ? '<a href="#/"><button type="button" class="secondary">초기화</button></a>' : ''}
      </form>
      <div class="tabs">${tabs}</div>
      <p class="muted">${items.length}건${f.q ? ` · "${esc(f.q)}" 검색 결과` : ''}</p>
      <div class="grid">${items.map(gb => `
        <a class="card" href="#/gb/${gb.id}">
          ${badge(statusOf(gb))} <span class="badge">${COUNTRY[gb.originCountry]}</span> ${taxTag(gb)}
          <h2>${esc(gb.title)}</h2>
          <div class="price">${won(gb.unitPrice)}</div>
          <div class="muted">해외 배송비 ${won(gb.shippingFee)} ÷ ${gb.participantCount}명 → 1인 ${won(gb.shippingSharePreview)}</div>
          <div class="muted">${gb.willBeTaxed ? '면세 한도 초과 · 관세 부과 예정' : `면세 한도까지 ${won(gb.dutyFreeRemaining)} 남음`}</div>
          ${progress(gb)}
          <div class="muted">마감 ${when(gb.deadline)} · 주최 ${esc(gb.hostName)}</div>
        </a>`).join('') || '<p class="muted">조건에 맞는 공동구매가 없습니다.</p>'}</div>`;
    document.getElementById('search').addEventListener('submit', e => {
      e.preventDefault();
      location.hash = link({ q: e.target.q.value.trim(), country: e.target.country.value, taxMode: e.target.taxMode.value });
    });
    // 선택 상자는 바꾸자마자 바로 적용
    for (const name of ['country', 'taxMode']) document.querySelector(`#search select[name=${name}]`)
      .addEventListener('change', e => { location.hash = link({ q: e.target.form.q.value.trim(), [name]: e.target.value }); });
  },
  listReq: 0,

  async detail([id]) {
    const gb = await api('GET', `/api/group-buys/${id}`);
    const my = gb.myParticipation;
    const open = gb.status === 'RECRUITING' && !gb.deadlinePassed;
    // 1인 배송비: 마감 전에는 예상(인원 변동에 따라 바뀜), 마감 후에는 확정값
    const myShare = my?.shippingShare ?? (my?.status === 'JOINED' ? gb.shippingSharePreview : gb.shippingShareIfJoin);
    const payInfo = my?.status !== 'JOINED' ? '' : my.shippingShare === null
      ? '<span class="muted">(배송비는 예상 금액이며 마감 때 확정됩니다)</span>'
      : my.paidAt ? '<span class="badge COMPLETED">입금 확인됨</span>' : '<span class="badge EXPIRED">입금 대기</span>';
    let action = '';
    if (!session) action = `<p><a href="#/login">로그인</a> 후 참여할 수 있습니다.</p>`;
    else if (gb.hostId === session.user.id) action = `<p class="muted">내가 주최한 공동구매입니다.</p>`;
    else if (my?.status === 'JOINED') action = `
      <p>${badge('JOINED')} 내 수량 <b>${my.quantity}개</b> · 상품 ${won(my.quantity * gb.unitPrice)} + 배송비 ${won(myShare)}
        = <b>${won(my.quantity * gb.unitPrice + myShare)}</b> ${gb.willBeTaxed ? '<span class="muted">+ 관세 별도</span>' : ''} ${payInfo}</p>
      ${open ? `<form id="changeForm" class="row"><input type="number" name="quantity" min="1" max="${gb.perUserLimit}" value="${my.quantity}" required>
        <button>수량 변경</button><button type="button" class="danger" id="leave">참여 취소</button></form>`
        : '<p class="muted">마감된 공동구매는 수량 변경·취소를 할 수 없습니다.</p>'}`;
    else if (open) action = `
      <form id="joinForm" style="max-width:none">
        <div class="row"><input type="number" name="quantity" min="1" max="${gb.perUserLimit}" value="1" required style="width:90px">
          <button>참여하기</button><span class="muted">1인당 최대 ${gb.perUserLimit}개 · 더 받을 수 있는 수량 ${gb.dutyFreeQtyLeft}개</span></div>
        <div class="card" id="estimate" style="background:#f8faff"></div>
        ${gb.taxMode === 'ALLOW_TAXED' ? `<label class="row" style="display:flex"><input type="checkbox" name="taxConsent" required>
          면세 한도를 넘으면 관세·부가세가 붙고, 도착 후 실제 금액을 인원수로 나눠 내는 데 동의합니다.</label>` : ''}
      </form>`;

    $view.innerHTML = `
      <div class="card">
        ${badge(statusOf(gb))} <span class="badge">${COUNTRY[gb.originCountry]}</span> ${taxTag(gb)}
        <h1>${esc(gb.title)}</h1>
        <div class="price">${won(gb.unitPrice)} <span class="muted">/ 1개</span></div>
        <div class="card" style="background:#f8faff;margin:8px 0">
          <b>해외 배송비 나눠 내기</b><br>
          배송비 총액 ${won(gb.shippingFee)} ÷ 참여 ${gb.participantCount}명 = 1인 <b>${won(gb.shippingSharePreview)}</b>
          <span class="muted">${gb.status === 'RECRUITING' ? '(인원이 늘수록 줄어듭니다 · 마감 때 확정)' : '(확정)'}</span><br>
          <b>면세 한도</b> ${won(gb.dutyFreeLimit)} 중 ${won(gb.joinedQty * gb.unitPrice)} 사용 ·
          ${gb.taxMode === 'ALLOW_TAXED'
            ? (gb.willBeTaxed ? '<b style="color:var(--bad)">한도 초과 · 관세 부과 예정</b> <span class="muted">(관세·부가세는 도착 후 실제 금액을 인원수로 나눠 따로 정산)</span>'
                              : `남은 금액 ${won(gb.dutyFreeRemaining)} <span class="muted">(관세 감수 공구: 넘어도 진행하며, 참여자 모두 관세 분담에 동의함)</span>`)
            : `남은 금액 ${won(gb.dutyFreeRemaining)} <span class="muted">(한도를 넘으면 관세가 붙어 참여할 수 없어요)</span>`}
        </div>
        <p style="white-space:pre-wrap">${esc(gb.description)}</p>
        ${progress(gb)}
        <p class="muted">마감 ${when(gb.deadline)} · 주최 ${esc(gb.hostName)}</p>
        ${action}
      </div>
      ${gb.canManage ? `<div id="manage"></div>` : ''}`;

    // 내가 낼 금액 미리보기: 수량을 바꿀 때마다 다시 계산 (화면 계산은 안내용, 확정은 서버가 마감 때)
    const est = document.getElementById('estimate');
    if (est) {
      const qtyInput = document.querySelector('#joinForm input[name=quantity]');
      const paint = () => {
        const q = Math.max(0, Number(qtyInput.value) || 0);
        const goods = q * gb.unitPrice;
        const overLimit = (gb.joinedQty + q) * gb.unitPrice > gb.dutyFreeLimit;
        est.innerHTML = `<b>내가 낼 예상 금액</b><br>상품 ${won(gb.unitPrice)} × ${q}개 = ${won(goods)}
          + 해외 배송비 1인 몫 ${won(gb.shippingShareIfJoin)} = <b style="font-size:18px">${won(goods + gb.shippingShareIfJoin)}</b>
          ${overLimit ? (gb.taxMode === 'ALLOW_TAXED' ? '<br><span style="color:var(--bad)">+ 면세 한도 초과로 관세·부가세 별도</span>' : '<br><span style="color:var(--bad)">이 수량이면 면세 한도를 넘어 참여할 수 없어요</span>') : ''}
          <br><span class="muted">배송비는 참여 인원이 늘면 줄어들고, 마감 때 확정됩니다.</span>`;
      };
      qtyInput.addEventListener('input', paint); paint();
    }
    document.getElementById('joinForm')?.addEventListener('submit', submit(async f => {
      const body = { quantity: Number(f.quantity.value) };
      if (f.taxConsent) body.taxConsent = f.taxConsent.checked;
      await api('POST', `/api/group-buys/${id}/participations`, body);
      notify('참여했습니다.');
    }));
    document.getElementById('changeForm')?.addEventListener('submit', submit(async f => {
      await api('PATCH', `/api/participations/${my.id}`, { quantity: Number(f.quantity.value) });
      notify('수량을 변경했습니다.');
    }));
    document.getElementById('leave')?.addEventListener('click', run(async () => {
      await api('POST', `/api/participations/${my.id}/cancel`);
      notify('참여를 취소했습니다.');
    }));
    if (gb.canManage) await renderManage(gb);
  },

  async me() {
    if (!requireLogin()) return;
    const list = await api('GET', '/api/me/participations');
    const active = list.filter(p => p.status === 'JOINED' && !['FAILED', 'CANCELLED'].includes(p.groupBuyStatus));
    const unpaid = active.filter(p => !p.paidAt);
    // 배송비: 확정됐으면 확정값, 아니면 현재 인원 기준 예상값
    const shareOf = p => p.shippingShare ?? Math.ceil(p.shippingFee / Math.max(1, p.participantCount));
    const total = unpaid.reduce((sum, p) => sum + p.quantity * p.unitPrice + shareOf(p), 0);
    $view.innerHTML = `<h1>내 참여</h1>
      <div class="card" style="margin-bottom:16px"><b>아직 내지 않은 금액 합계</b> <span class="price">${won(total)}</span>
        <span class="muted">(${unpaid.length}건 · 모집 중인 건은 지금 인원 기준 예상 배송비 포함)</span></div>
      <table><thead><tr><th>공동구매</th><th>수량</th><th>상품 금액</th><th>1인 배송비</th><th>내가 낼 금액</th><th>내 상태</th><th>입금</th><th>공동구매 상태</th></tr></thead><tbody>
      ${list.map(p => `<tr><td><a href="#/gb/${p.groupBuyId}">${esc(p.groupBuyTitle)}</a></td><td>${p.quantity}</td>
        <td>${won(p.quantity * p.unitPrice)}</td><td>${p.shippingShare === null ? `${won(shareOf(p))} <span class="muted">(예상)</span>` : won(p.shippingShare)}</td>
        <td>${p.status === 'JOINED' ? `<b>${won(p.quantity * p.unitPrice + shareOf(p))}</b>${p.shippingShare === null ? ' <span class="muted">(예상)</span>' : ''}` : '-'}</td>
        <td>${badge(p.status)}</td><td>${p.paidAt ? '확인됨' : p.shippingShare !== null && p.status === 'JOINED' ? '대기' : '-'}</td><td>${badge(p.groupBuyStatus)}</td></tr>`).join('')
        || '<tr><td colspan="8" class="muted">참여한 공동구매가 없습니다.</td></tr>'}</tbody></table>`;
  },

  async hosting() {
    if (!requireLogin()) return;
    const list = await api('GET', '/api/me/group-buys');
    $view.innerHTML = `<h1>내가 연 공동구매</h1><div class="grid">${list.map(gb => `
      <a class="card" href="#/gb/${gb.id}">${badge(statusOf(gb))}<h2>${esc(gb.title)}</h2>${progress(gb)}</a>`).join('')
      || '<p class="muted">아직 없습니다. <a href="#/new">새 공동구매 열기</a></p>'}</div>`;
  },

  async new() { if (requireLogin()) groupBuyForm(); },
  async edit([id]) { if (requireLogin()) groupBuyForm(await api('GET', `/api/group-buys/${id}`)); },

  async login() {
    $view.innerHTML = `<h1>로그인</h1><form id="f">
      <label>아이디<input name="username" required autocomplete="username"></label>
      <label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label>
      <button>로그인</button><p class="muted">계정이 없나요? <a href="#/signup">회원가입</a></p></form>`;
    document.getElementById('f').addEventListener('submit', submit(async f => {
      setSession(await api('POST', '/api/auth/login', { username: f.username.value.trim(), password: f.password.value }));
      renderNav(); location.hash = '#/'; notify(`${session.user.name}님, 환영합니다.`);
    }, false));
  },

  async signup() {
    $view.innerHTML = `<h1>회원가입</h1><form id="f">
      <label>아이디 <span class="muted">영문 소문자·숫자·_ 4~20자</span><input name="username" required pattern="[a-z0-9_]{4,20}"></label>
      <label>이름<input name="name" required maxlength="30"></label>
      <label>비밀번호 <span class="muted">8자 이상</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
      <button>가입하기</button></form>`;
    document.getElementById('f').addEventListener('submit', submit(async f => {
      setSession(await api('POST', '/api/auth/signup', { username: f.username.value.trim(), name: f.name.value.trim(), password: f.password.value }));
      renderNav(); location.hash = '#/'; notify('가입했습니다.');
    }, false));
  },
};

async function renderManage(gb) {
  const box = document.getElementById('manage');
  const [parts, logs] = await Promise.all([api('GET', `/api/group-buys/${gb.id}/participations`), api('GET', `/api/group-buys/${gb.id}/logs`)]);
  const terminal = ['COMPLETED', 'FAILED', 'CANCELLED'].includes(gb.status);
  box.innerHTML = `
    <h2>주최자 관리</h2>
    <div class="card">
      <div class="row">
        ${gb.status === 'RECRUITING' ? `<a href="#/edit/${gb.id}"><button class="secondary">수정</button></a><button id="close">마감하기</button>` : ''}
        ${gb.status === 'CLOSED' ? `<button id="complete">완료 처리 (전원 입금 후)</button>` : ''}
        ${parts.length === 0 ? `<button class="danger" id="delete">삭제</button>` : ''}
      </div>
      ${!terminal ? `<form id="cancelForm" class="row" style="margin-top:12px;max-width:none">
        <input name="reason" placeholder="모집 취소 사유 (2자 이상)" required minlength="2" style="flex:1">
        <button class="danger">모집 취소</button></form>` : '<p class="muted">종료된 공동구매입니다. 더 이상 변경할 수 없습니다.</p>'}
    </div>
    <h2>참여자 (${parts.filter(p => p.status === 'JOINED').length}명)</h2>
    <table><thead><tr><th>이름</th><th>수량</th><th>상태</th><th>정산 금액</th><th>입금</th><th>참여 시각</th></tr></thead><tbody>
      ${parts.map(p => `<tr><td>${esc(p.userName)}</td><td>${p.quantity}</td><td>${badge(p.status)}</td>
        <td>${p.shippingShare === null ? '<span class="muted">마감 때 확정</span>' : won(p.quantity * gb.unitPrice + p.shippingShare)}</td>
        <td>${p.paidAt ? '확인됨' : gb.status === 'CLOSED' && p.status === 'JOINED' ? `<button class="secondary" data-pay="${p.id}">입금 확인</button>` : '-'}</td>
        <td>${when(p.createdAt)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">아직 참여자가 없습니다.</td></tr>'}</tbody></table>
    <h2>변경 이력</h2>
    <table><thead><tr><th>시각</th><th>누가</th><th>무엇을</th><th>상태</th><th>수량/사유</th></tr></thead><tbody>
      ${logs.map(l => `<tr><td>${when(l.createdAt)}</td><td>${esc(l.actorName)}</td><td>${ACTION_LABEL[l.action] ?? l.action}</td>
        <td>${l.fromStatus ? `${STATUS_LABEL[l.fromStatus] ?? l.fromStatus} → ` : ''}${STATUS_LABEL[l.toStatus] ?? l.toStatus ?? ''}</td>
        <td>${esc(l.reason ?? l.quantity ?? '')}</td></tr>`).join('')}</tbody></table>`;
  document.getElementById('close')?.addEventListener('click', run(async () => {
    const r = await api('POST', `/api/group-buys/${gb.id}/close`);
    notify(r.status === 'CLOSED' ? '모집 성공으로 마감했습니다.' : '목표 미달로 모집 실패 처리했습니다.');
  }));
  box.querySelectorAll('[data-pay]').forEach(btn => btn.addEventListener('click', run(async () => {
    await api('POST', `/api/participations/${btn.dataset.pay}/confirm-payment`); notify('입금을 확인했습니다.');
  })));
  document.getElementById('complete')?.addEventListener('click', run(async () => { await api('POST', `/api/group-buys/${gb.id}/complete`); notify('완료 처리했습니다.'); }));
  document.getElementById('delete')?.addEventListener('click', run(async () => {
    await api('DELETE', `/api/group-buys/${gb.id}`); notify('삭제했습니다.'); location.hash = '#/hosting';
  }, false));
  document.getElementById('cancelForm')?.addEventListener('submit', submit(async f => {
    await api('POST', `/api/group-buys/${gb.id}/cancel`, { reason: f.reason.value.trim() }); notify('모집을 취소했습니다. 모든 참여가 함께 취소되었습니다.');
  }));
}

function groupBuyForm(gb) {
  const d = gb ?? { title: '', description: '', unitPrice: 15000, shippingFee: 30000, originCountry: 'JP', dutyFreeLimit: 200000, taxMode: 'DUTY_FREE_ONLY', targetQty: 5, maxQty: 10, perUserLimit: 2, deadline: new Date(Date.now() + 3 * 86400000).toISOString() };
  const locked = gb && gb.joinedQty > 0;
  $view.innerHTML = `<h1>${gb ? '공동구매 수정' : '새 공동구매 열기'}</h1><form id="f">
    <label>제목<input name="title" required minlength="2" maxlength="60" value="${esc(d.title)}"></label>
    <label>설명<textarea name="description" rows="4" maxlength="1000">${esc(d.description)}</textarea></label>
    <label>1개 가격(원)<input name="unitPrice" type="number" min="0" required value="${d.unitPrice}" ${locked ? 'disabled' : ''}></label>
    <label>해외 배송비 총액(원) <span class="muted">참여 인원수로 나눠 냅니다</span><input name="shippingFee" type="number" min="0" required value="${d.shippingFee}" ${locked ? 'disabled' : ''}></label>
    <label>구매 국가<select name="originCountry" ${locked ? 'disabled' : ''}>${Object.entries(COUNTRY).map(([c, n]) => `<option value="${c}" ${c === d.originCountry ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>관세 처리<select name="taxMode" ${locked ? 'disabled' : ''}>
      <option value="DUTY_FREE_ONLY" ${d.taxMode === 'DUTY_FREE_ONLY' ? 'selected' : ''}>면세 한도 안에서만 모집 (넘는 참여는 거절)</option>
      <option value="ALLOW_TAXED" ${d.taxMode === 'ALLOW_TAXED' ? 'selected' : ''}>관세 감수 (한도 초과 허용, 참여자 동의 필수)</option></select></label>
    <label>면세 한도(원) <span class="muted">모인 수량 × 가격이 이 금액을 넘으면 참여를 막습니다 (예: 150달러 ≈ 200,000원)</span><input name="dutyFreeLimit" type="number" min="1" required value="${d.dutyFreeLimit}" ${locked ? 'disabled' : ''}></label>
    <label>목표 수량 <span class="muted">이만큼 모이면 모집 성공</span><input name="targetQty" type="number" min="1" required value="${d.targetQty}"></label>
    <label>최대 수량 <span class="muted">이 이상은 참여 불가</span><input name="maxQty" type="number" min="1" required value="${d.maxQty}"></label>
    <label>1인당 최대 수량<input name="perUserLimit" type="number" min="1" required value="${d.perUserLimit}" ${locked ? 'disabled' : ''}></label>
    <label>마감 시각<input name="deadline" type="datetime-local" required value="${toLocalInput(d.deadline)}"></label>
    ${locked ? '<p class="muted">참여자가 있어 가격·배송비·국가·면세 한도·관세 처리·1인당 수량은 바꿀 수 없습니다.</p>' : ''}
    <button>${gb ? '저장' : '등록'}</button></form>`;
  // 국가를 바꾸면 면세 한도 기본값을 채워 줌 (미국 200달러 ≈ 270,000원, 그 외 150달러 ≈ 200,000원)
  document.querySelector('select[name=originCountry]').addEventListener('change', e => {
    document.querySelector('input[name=dutyFreeLimit]').value = DEFAULT_LIMIT(e.target.value);
  });
  document.getElementById('f').addEventListener('submit', submit(async f => {
    const body = {
      title: f.title.value, description: f.description.value,
      targetQty: Number(f.targetQty.value), maxQty: Number(f.maxQty.value),
      deadline: new Date(f.deadline.value).toISOString(),
    };
    if (!locked) { body.unitPrice = Number(f.unitPrice.value); body.shippingFee = Number(f.shippingFee.value); body.dutyFreeLimit = Number(f.dutyFreeLimit.value); body.originCountry = f.originCountry.value; body.taxMode = f.taxMode.value; body.perUserLimit = Number(f.perUserLimit.value); }
    const saved = gb ? await api('PATCH', `/api/group-buys/${gb.id}`, body) : await api('POST', '/api/group-buys', body);
    notify(gb ? '저장했습니다.' : '등록했습니다.');
    location.hash = `#/gb/${saved.id}`;
  }, false));
}

function requireLogin() {
  if (session) return true;
  notify('로그인이 필요합니다.', true); location.hash = '#/login'; return false;
}
// 버튼 중복 클릭 방지 + 서버 오류 메시지 표시 + (기본) 처리 후 화면 새로 그림
function run(fn, rerender = true) {
  return async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try { await fn(e); if (rerender) await route(); }
    catch (err) { notify(err.message, true); if (rerender) await route(); }
    finally { btn.disabled = false; }
  };
}
function submit(fn, rerender = true) {
  return async e => {
    e.preventDefault();
    const btns = e.target.querySelectorAll('button'); btns.forEach(b => (b.disabled = true));
    try { await fn(e.target); if (rerender) await route(); }
    catch (err) { notify(err.message, true); if (rerender) await route(); }
    finally { btns.forEach(b => (b.disabled = false)); }
  };
}

async function route() {
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const parts = path.split('/').filter(Boolean);
  const name = { '': 'list', gb: 'detail', me: 'me', hosting: 'hosting', new: 'new', edit: 'edit', login: 'login', signup: 'signup' }[parts[0] ?? ''] ?? 'list';
  try { await views[name](parts.slice(1), new URLSearchParams(qs)); }
  catch (err) { $view.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
}

window.addEventListener('hashchange', route);
renderNav();
route();
