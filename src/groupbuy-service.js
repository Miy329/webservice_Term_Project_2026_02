import { notFound, forbidden, conflict, badInput } from './errors.js';

/*
 * 공동구매 업무 규칙
 *
 * 해외 배송비 분담: 1인 배송비 = ceil(배송비 총액 / 참여 인원).
 *   모집 중에는 '예상' 금액만 보여주고, 마감(CLOSED) 순간 참여마다 확정 금액을 저장합니다.
 *   (11주차 쿠폰 예시: 미리보기는 계산만, 확정 시점에 다시 검사하고 저장)
 *
 * 면세 한도: 한 번에 들여오는 총 상품 금액이 면세 한도를 넘으면 전체에 관세가 붙으므로
 *   - DUTY_FREE_ONLY(기본): (모인 수량 + 내 수량) × 상품 가격 ≤ 면세 한도 일 때만 참여·수량 변경 허용 (같으면 허용)
 *   - ALLOW_TAXED(관세 감수): 한도를 넘어도 진행. 대신 관세는 상자 전체에 붙으므로 참여자 전원이 '관세 부담 동의'를 해야 참여 가능
 *
 * 공동구매 상태:  RECRUITING(모집 중) ─close→ CLOSED(모집 성공·정산 확정) ─complete→ COMPLETED(완료, 전원 입금 확인 필요)
 *                     │                  └ (마감 시각 이후 & 목표 미달) → FAILED(모집 실패)
 *                     └─cancel→ CANCELLED(주최 취소)   ※ CLOSED에서도 cancel 가능
 *                 COMPLETED / FAILED / CANCELLED 는 종료 상태 → 어떤 변경도 거절
 * 참여 상태:      JOINED ⇄ CANCELLED  (모집 중 & 마감 전에만 변경 가능)
 *
 * 모든 변경은 inTransaction 안에서 "조회 → 규칙 검사 → 저장 → 이력" 순서로 처리합니다.
 */

const TERMINAL = ['COMPLETED', 'FAILED', 'CANCELLED'];

export const errors = {
  notRecruiting: () => conflict('NOT_RECRUITING', '모집 중인 공동구매가 아닙니다.'),
  deadlinePassed: () => conflict('DEADLINE_PASSED', '모집 마감 시각이 지났습니다.'),
  alreadyJoined: () => conflict('ALREADY_JOINED', '이미 참여한 공동구매입니다. 수량 변경을 이용하세요.'),
  overCapacity: left => conflict('OVER_CAPACITY', `남은 수량(${left}개)을 초과했습니다.`),
  overDutyFree: (limit, qtyLeft) => conflict('OVER_DUTY_FREE_LIMIT', `면세 한도(${limit.toLocaleString('ko-KR')}원)를 넘어 관세가 붙습니다. 지금은 최대 ${qtyLeft}개까지 참여할 수 있습니다.`),
  taxConsentRequired: () => conflict('TAX_CONSENT_REQUIRED', '관세 감수 공동구매입니다. 관세·부가세 분담에 동의해야 참여할 수 있습니다.'),
  overLimit: limit => conflict('OVER_PER_USER_LIMIT', `1인당 최대 ${limit}개까지 참여할 수 있습니다.`),
  hostCannotJoin: () => conflict('HOST_CANNOT_JOIN', '주최자는 자신의 공동구매에 참여할 수 없습니다.'),
  targetNotReached: () => conflict('TARGET_NOT_REACHED', '목표 수량에 도달하지 않아 조기 마감할 수 없습니다. 마감 시각 이후에 마감하면 모집 실패로 처리됩니다.'),
  invalidState: () => conflict('INVALID_STATE', '현재 상태에서는 이 작업을 수행할 수 없습니다.'),
  hasParticipants: () => conflict('HAS_PARTICIPANTS', '참여 기록이 있어 삭제할 수 없습니다. 모집 취소를 이용하세요.'),
  lockedField: f => conflict('LOCKED_FIELD', `참여자가 있어 ${f}을(를) 바꿀 수 없습니다.`),
  notActive: () => conflict('PARTICIPATION_NOT_ACTIVE', '이미 취소된 참여입니다.'),
  notClosed: () => conflict('NOT_CLOSED', '모집이 마감되어 정산이 확정된 뒤에만 입금을 확인할 수 있습니다.'),
  alreadyPaid: () => conflict('ALREADY_PAID', '이미 입금 확인된 참여입니다.'),
  unpaid: n => conflict('UNPAID_PARTICIPANTS', `입금 확인이 안 된 참여자가 ${n}명 있어 완료할 수 없습니다.`),
};

// BEGIN IMMEDIATE: 쓰기 잠금을 먼저 잡아서 다른 요청(다른 서버 프로세스 포함)이 중간에 끼어들지 못하게 합니다.
// 중간에 하나라도 실패하면 ROLLBACK → 일부만 저장되는 일이 없습니다.
export function inTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    if (/UNIQUE constraint failed: participations/.test(err?.message)) throw errors.alreadyJoined();
    if (/CHECK constraint failed: .*joined_qty/.test(err?.message)) throw errors.overCapacity(0);
    throw err;
  }
}

// 1인 배송비: 원 단위 올림 (주최자가 배송비를 덜 받는 일이 없도록)
export const shippingShare = (fee, people) => (people > 0 ? Math.ceil(fee / people) : fee);

// 면세 한도 안에서 더 참여할 수 있는 수량
export const dutyFreeQtyLeft = (limit, unitPrice, joinedQty) =>
  unitPrice > 0 ? Math.max(0, Math.floor(limit / unitPrice) - joinedQty) : Infinity;

export function createGroupBuyService(repo, { clock = () => new Date() } = {}) {
  const db = repo.db;
  const isPast = deadline => clock().getTime() >= Date.parse(deadline);
  const canManage = (actor, gb) => actor.role === 'ADMIN' || gb.hostId === actor.id;

  function load(id) { const gb = repo.groupBuy(id); if (!gb) throw notFound('공동구매'); return gb; }
  function loadParticipation(id) { const p = repo.participation(id); if (!p) throw notFound('참여'); return p; }

  // 참여·수량 변경·참여 취소의 공통 조건: 모집 중이고 마감 전
  function assertOpen(gb) {
    if (gb.status !== 'RECRUITING') throw errors.notRecruiting();
    if (isPast(gb.deadline)) throw errors.deadlinePassed();
  }
  function assertQuantity(gb, qty, currentQty = 0) {
    if (qty > gb.perUserLimit) throw errors.overLimit(gb.perUserLimit);
    const left = gb.maxQty - gb.joinedQty + currentQty;
    if (qty > left) throw errors.overCapacity(left);
    // 면세 한도: 참여 후 총 상품 금액이 한도 이하여야 함
    const othersQty = gb.joinedQty - currentQty;
    if (gb.taxMode === 'DUTY_FREE_ONLY' && (othersQty + qty) * gb.unitPrice > gb.dutyFreeLimit)
      throw errors.overDutyFree(gb.dutyFreeLimit, dutyFreeQtyLeft(gb.dutyFreeLimit, gb.unitPrice, othersQty));
  }
  function validateFields(f) {
    if (f.maxQty < f.targetQty) throw badInput('최대 수량은 목표 수량 이상이어야 합니다.');
    if (f.perUserLimit > f.maxQty) throw badInput('1인당 한도는 최대 수량 이하여야 합니다.');
    if (isPast(f.deadline)) throw badInput('마감 시각은 현재 이후여야 합니다.');
    if (f.taxMode === 'DUTY_FREE_ONLY' && f.targetQty * f.unitPrice > f.dutyFreeLimit) throw badInput('목표 수량만큼만 모여도 면세 한도를 넘습니다. 목표 수량이나 가격을 낮추세요.');
  }

  return {
    isPast,

    create(actor, f) {
      validateFields(f);
      return inTransaction(db, () => {
        const id = repo.insertGroupBuy(actor.id, f);
        repo.log({ groupBuyId: id, actorId: actor.id, action: 'CREATE', toStatus: 'RECRUITING' });
        return repo.groupBuy(id);
      });
    },

    // 주최자만, 모집 중일 때만. 참여자가 생기면 가격·1인 한도는 고정.
    update(actor, id, patch) {
      return inTransaction(db, () => {
        const gb = load(id);
        if (gb.hostId !== actor.id) throw forbidden('주최자만 수정할 수 있습니다.');
        if (gb.status !== 'RECRUITING') throw errors.notRecruiting();
        const next = { ...gb, ...patch };
        if (gb.joinedQty > 0) {
          if (patch.unitPrice !== undefined && patch.unitPrice !== gb.unitPrice) throw errors.lockedField('가격');
          if (patch.perUserLimit !== undefined && patch.perUserLimit !== gb.perUserLimit) throw errors.lockedField('1인당 한도');
          if (patch.dutyFreeLimit !== undefined && patch.dutyFreeLimit !== gb.dutyFreeLimit) throw errors.lockedField('면세 한도');
          if (patch.taxMode !== undefined && patch.taxMode !== gb.taxMode) throw errors.lockedField('관세 처리 방식');
          if (patch.originCountry !== undefined && patch.originCountry !== gb.originCountry) throw errors.lockedField('구매 국가');
          if (patch.shippingFee !== undefined && patch.shippingFee !== gb.shippingFee) throw errors.lockedField('배송비');
        }
        if (next.maxQty < gb.joinedQty) throw conflict('BELOW_JOINED', `이미 ${gb.joinedQty}개가 참여되어 최대 수량을 그보다 줄일 수 없습니다.`);
        validateFields(next);
        repo.updateGroupBuy(id, next);
        repo.log({ groupBuyId: id, actorId: actor.id, action: 'UPDATE', reason: Object.keys(patch).join(',') });
        return repo.groupBuy(id);
      });
    },

    // 참여 기록이 한 번도 없을 때만 실제 삭제. 그 외에는 cancel(취소 상태)로 남깁니다.
    remove(actor, id) {
      return inTransaction(db, () => {
        const gb = load(id);
        if (!canManage(actor, gb)) throw forbidden();
        if (repo.participationCount(id) > 0) throw errors.hasParticipants();
        repo.deleteGroupBuy(id);
      });
    },

    join(actor, id, qty, taxConsent = false) {
      return inTransaction(db, () => {
        const gb = load(id);
        if (gb.hostId === actor.id) throw errors.hostCannotJoin();
        assertOpen(gb);
        const existing = repo.participationOf(id, actor.id);
        if (existing?.status === 'JOINED') throw errors.alreadyJoined();
        if (gb.taxMode === 'ALLOW_TAXED' && taxConsent !== true) throw errors.taxConsentRequired();
        assertQuantity(gb, qty);
        let pid;
        if (existing) { repo.rejoin(existing.id, qty, taxConsent); pid = existing.id; }   // 취소했던 사람은 재참여
        else pid = repo.insertParticipation(id, actor.id, qty, taxConsent);
        repo.addJoinedQty(id, qty);
        repo.log({ groupBuyId: id, participationId: pid, actorId: actor.id, action: 'JOIN', toStatus: 'JOINED', quantity: qty });
        return repo.participation(pid);
      });
    },

    changeQuantity(actor, participationId, qty) {
      return inTransaction(db, () => {
        const p = loadParticipation(participationId);
        if (p.userId !== actor.id) throw forbidden('본인의 참여만 변경할 수 있습니다.');
        if (p.status !== 'JOINED') throw errors.notActive();
        const gb = load(p.groupBuyId);
        assertOpen(gb);
        assertQuantity(gb, qty, p.quantity);
        repo.setQuantity(p.id, qty);
        repo.addJoinedQty(gb.id, qty - p.quantity);
        repo.log({ groupBuyId: gb.id, participationId: p.id, actorId: actor.id, action: 'CHANGE_QTY', quantity: qty, reason: `${p.quantity}→${qty}` });
        return repo.participation(p.id);
      });
    },

    // 마감 후 취소 불가 (모집 성공 후 빠지면 주최자가 주문을 못 하므로)
    leave(actor, participationId) {
      return inTransaction(db, () => {
        const p = loadParticipation(participationId);
        if (p.userId !== actor.id) throw forbidden('본인의 참여만 취소할 수 있습니다.');
        if (p.status !== 'JOINED') throw errors.notActive();
        const gb = load(p.groupBuyId);
        assertOpen(gb);
        repo.cancelParticipation(p.id);
        repo.addJoinedQty(gb.id, -p.quantity);
        repo.log({ groupBuyId: gb.id, participationId: p.id, actorId: actor.id, action: 'LEAVE', fromStatus: 'JOINED', toStatus: 'CANCELLED', quantity: p.quantity });
        return repo.participation(p.id);
      });
    },

    // 마감: 마감 전이면 목표 달성 시에만(조기 마감), 마감 후면 목표 달성 → CLOSED / 미달 → FAILED
    close(actor, id) {
      return inTransaction(db, () => {
        const gb = load(id);
        if (!canManage(actor, gb)) throw forbidden('주최자 또는 관리자만 마감할 수 있습니다.');
        if (gb.status !== 'RECRUITING') throw errors.notRecruiting();
        const reached = gb.joinedQty >= gb.targetQty;
        if (!reached && !isPast(gb.deadline)) throw errors.targetNotReached();
        const to = reached ? 'CLOSED' : 'FAILED';
        repo.setStatus(id, to);
        let reason = null;
        if (to === 'FAILED') { repo.cancelAllParticipations(id); repo.resetJoinedQty(id); }
        else {
          // 정산 확정: 지금 인원으로 1인 배송비를 계산해 저장 (이후 변하지 않음)
          const share = shippingShare(gb.shippingFee, gb.participantCount);
          repo.fixShippingShare(id, share);
          reason = `1인 배송비 ${share}원 (${gb.shippingFee}원 / ${gb.participantCount}명)`;
        }
        repo.log({ groupBuyId: id, actorId: actor.id, action: reached ? 'CLOSE' : 'FAIL', fromStatus: 'RECRUITING', toStatus: to, quantity: gb.joinedQty, reason });
        return repo.groupBuy(id);
      });
    },

    // 입금 확인: 주최자/관리자만, 정산이 확정된(CLOSED) 뒤, 참여 중인 건을 한 번만 (과제2의 '담당자 승인'과 같은 구조)
    confirmPayment(actor, participationId) {
      return inTransaction(db, () => {
        const p = loadParticipation(participationId);
        const gb = load(p.groupBuyId);
        if (!canManage(actor, gb)) throw forbidden('주최자 또는 관리자만 입금을 확인할 수 있습니다.');
        if (gb.status !== 'CLOSED') throw errors.notClosed();
        if (p.status !== 'JOINED') throw errors.notActive();
        if (p.paidAt) throw errors.alreadyPaid();
        repo.markPaid(p.id);
        const amount = p.quantity * gb.unitPrice + (p.shippingShare ?? 0);
        repo.log({ groupBuyId: gb.id, participationId: p.id, actorId: actor.id, action: 'CONFIRM_PAYMENT', quantity: p.quantity, reason: `${amount}원` });
        return repo.participation(p.id);
      });
    },

    complete(actor, id) {
      return inTransaction(db, () => {
        const gb = load(id);
        if (!canManage(actor, gb)) throw forbidden('주최자 또는 관리자만 완료 처리할 수 있습니다.');
        if (gb.status !== 'CLOSED') throw errors.invalidState();
        const unpaid = repo.unpaidCount(id);
        if (unpaid > 0) throw errors.unpaid(unpaid);
        repo.setStatus(id, 'COMPLETED');
        repo.log({ groupBuyId: id, actorId: actor.id, action: 'COMPLETE', fromStatus: 'CLOSED', toStatus: 'COMPLETED' });
        return repo.groupBuy(id);
      });
    },

    // 공동구매 취소 + 모든 참여 취소 + 수량 0 + 이력 → 한 트랜잭션 (일부만 반영되면 안 됨)
    cancel(actor, id, reason) {
      return inTransaction(db, () => {
        const gb = load(id);
        if (!canManage(actor, gb)) throw forbidden('주최자 또는 관리자만 취소할 수 있습니다.');
        if (TERMINAL.includes(gb.status)) throw errors.invalidState();
        repo.setStatus(id, 'CANCELLED');
        const cancelled = repo.cancelAllParticipations(id);
        repo.resetJoinedQty(id);
        repo.log({ groupBuyId: id, actorId: actor.id, action: 'CANCEL', fromStatus: gb.status, toStatus: 'CANCELLED', quantity: cancelled, reason });
        return repo.groupBuy(id);
      });
    },
  };
}
