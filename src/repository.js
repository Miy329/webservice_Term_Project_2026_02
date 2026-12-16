// SQL만 모아 둔 곳입니다. 권한·상태 규칙은 여기서 검사하지 않고 service에서 판단합니다.
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const GB_SELECT = `SELECT g.id, g.host_id AS hostId, u.name AS hostName, g.title, g.description,
  g.unit_price AS unitPrice, g.shipping_fee AS shippingFee, g.origin_country AS originCountry, g.duty_free_limit AS dutyFreeLimit, g.tax_mode AS taxMode,
  (SELECT COUNT(*) FROM participations x WHERE x.group_buy_id = g.id AND x.status = 'JOINED') AS participantCount,
  g.target_qty AS targetQty, g.max_qty AS maxQty, g.per_user_limit AS perUserLimit,
  g.joined_qty AS joinedQty, g.deadline, g.status, g.created_at AS createdAt, g.updated_at AS updatedAt
  FROM group_buys g JOIN users u ON u.id = g.host_id`;
const PART_SELECT = `SELECT p.id, p.group_buy_id AS groupBuyId, p.user_id AS userId, u.name AS userName,
  p.quantity, p.status, p.shipping_share AS shippingShare, p.tax_consent AS taxConsent, p.paid_at AS paidAt, p.created_at AS createdAt, p.updated_at AS updatedAt, g.title AS groupBuyTitle,
  g.status AS groupBuyStatus, g.deadline, g.unit_price AS unitPrice, g.shipping_fee AS shippingFee, g.tax_mode AS taxMode,
  (SELECT COUNT(*) FROM participations x WHERE x.group_buy_id = g.id AND x.status = 'JOINED') AS participantCount
  FROM participations p JOIN users u ON u.id = p.user_id JOIN group_buys g ON g.id = p.group_buy_id`;

export function createRepository(db) {
  return {
    db,
    // ---- 공동구매 ----
    groupBuy: id => db.prepare(`${GB_SELECT} WHERE g.id=?`).get(id),
    // 통합 검색·필터: 조건이 있는 것만 WHERE에 붙이고 값은 모두 ? 바인딩 (SQL 인젝션 방지)
    groupBuys({ status, q, country, taxMode } = {}) {
      const where = [], params = [];
      if (status) { where.push('g.status = ?'); params.push(status); }
      if (country) { where.push('g.origin_country = ?'); params.push(country); }
      if (taxMode) { where.push('g.tax_mode = ?'); params.push(taxMode); }
      if (q) {
        // %, _ 는 LIKE 특수문자라 이스케이프해서 글자 그대로 검색
        const like = `%${q.replace(/[\\%_]/g, c => '\\' + c)}%`;
        where.push("(g.title LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\')");
        params.push(like, like);
      }
      const sql = `${GB_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY CASE g.status WHEN 'RECRUITING' THEN 0 ELSE 1 END, g.deadline`;
      return db.prepare(sql).all(...params);
    },
    hostedBy: userId => db.prepare(`${GB_SELECT} WHERE g.host_id=? ORDER BY g.id DESC`).all(userId),
    insertGroupBuy(hostId, f) {
      const r = db.prepare(`INSERT INTO group_buys(host_id,title,description,unit_price,shipping_fee,origin_country,duty_free_limit,tax_mode,target_qty,max_qty,per_user_limit,deadline)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(hostId, f.title, f.description, f.unitPrice, f.shippingFee, f.originCountry, f.dutyFreeLimit, f.taxMode, f.targetQty, f.maxQty, f.perUserLimit, f.deadline);
      return Number(r.lastInsertRowid);
    },
    updateGroupBuy(id, f) {
      db.prepare(`UPDATE group_buys SET title=?, description=?, unit_price=?, shipping_fee=?, origin_country=?, duty_free_limit=?, tax_mode=?, target_qty=?, max_qty=?, per_user_limit=?,
        deadline=?, updated_at=${NOW} WHERE id=?`)
        .run(f.title, f.description, f.unitPrice, f.shippingFee, f.originCountry, f.dutyFreeLimit, f.taxMode, f.targetQty, f.maxQty, f.perUserLimit, f.deadline, id);
    },
    deleteGroupBuy: id => db.prepare('DELETE FROM group_buys WHERE id=?').run(id),
    setStatus: (id, status) => db.prepare(`UPDATE group_buys SET status=?, updated_at=${NOW} WHERE id=?`).run(status, id),
    addJoinedQty: (id, delta) => db.prepare(`UPDATE group_buys SET joined_qty=joined_qty+?, updated_at=${NOW} WHERE id=?`).run(delta, id),
    resetJoinedQty: id => db.prepare(`UPDATE group_buys SET joined_qty=0, updated_at=${NOW} WHERE id=?`).run(id),
    participationCount: gbId => db.prepare('SELECT COUNT(*) AS n FROM participations WHERE group_buy_id=?').get(gbId).n,

    // ---- 참여 ----
    participation: id => db.prepare(`${PART_SELECT} WHERE p.id=?`).get(id),
    participationOf: (gbId, userId) => db.prepare(`${PART_SELECT} WHERE p.group_buy_id=? AND p.user_id=?`).get(gbId, userId),
    participationsOf: gbId => db.prepare(`${PART_SELECT} WHERE p.group_buy_id=? ORDER BY p.id`).all(gbId),
    myParticipations: userId => db.prepare(`${PART_SELECT} WHERE p.user_id=? ORDER BY p.id DESC`).all(userId),
    insertParticipation(gbId, userId, qty, taxConsent = false) {
      const r = db.prepare('INSERT INTO participations(group_buy_id,user_id,quantity,tax_consent) VALUES (?,?,?,?)').run(gbId, userId, qty, taxConsent ? 1 : 0);
      return Number(r.lastInsertRowid);
    },
    rejoin: (id, qty, taxConsent = false) => db.prepare(`UPDATE participations SET status='JOINED', quantity=?, tax_consent=?, updated_at=${NOW} WHERE id=?`).run(qty, taxConsent ? 1 : 0, id),
    setQuantity: (id, qty) => db.prepare(`UPDATE participations SET quantity=?, updated_at=${NOW} WHERE id=?`).run(qty, id),
    cancelParticipation: id => db.prepare(`UPDATE participations SET status='CANCELLED', updated_at=${NOW} WHERE id=?`).run(id),
    // 마감 시 1인 배송비를 확정해 참여마다 저장 (이후 인원 변동과 무관하게 고정)
    fixShippingShare: (gbId, share) => db.prepare(`UPDATE participations SET shipping_share=?, updated_at=${NOW}
      WHERE group_buy_id=? AND status='JOINED'`).run(share, gbId).changes,
    markPaid: id => db.prepare(`UPDATE participations SET paid_at=${NOW}, updated_at=${NOW} WHERE id=?`).run(id),
    unpaidCount: gbId => db.prepare("SELECT COUNT(*) AS n FROM participations WHERE group_buy_id=? AND status='JOINED' AND paid_at IS NULL").get(gbId).n,
    cancelAllParticipations: gbId => db.prepare(`UPDATE participations SET status='CANCELLED', updated_at=${NOW}
      WHERE group_buy_id=? AND status='JOINED'`).run(gbId).changes,

    // ---- 이력 ----
    log({ groupBuyId, participationId = null, actorId, action, fromStatus = null, toStatus = null, quantity = null, reason = null }) {
      db.prepare(`INSERT INTO activity_logs(group_buy_id,participation_id,actor_id,action,from_status,to_status,quantity,reason)
        VALUES (?,?,?,?,?,?,?,?)`).run(groupBuyId, participationId, actorId, action, fromStatus, toStatus, quantity, reason);
    },
    logs: gbId => db.prepare(`SELECT l.id, l.action, l.actor_id AS actorId, u.name AS actorName, l.participation_id AS participationId,
      l.from_status AS fromStatus, l.to_status AS toStatus, l.quantity, l.reason, l.created_at AS createdAt
      FROM activity_logs l JOIN users u ON u.id=l.actor_id WHERE l.group_buy_id=? ORDER BY l.id`).all(gbId),
  };
}
