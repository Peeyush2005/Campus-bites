// ============================================================
//  Kuksi / CampusBites — js/queue.js
//  Queue position & wait-time display helpers (server-assigned queueNumber)
// ============================================================

const QueueManager = {
  getQueuePosition(order) {
    if (!order) return 1;
    return Number(order.queueNumber) > 0 ? Number(order.queueNumber) : 1;
  },

  async getWaitTimeStr(vendorId, queuePos) {
    const minWait = 2;
    if (queuePos <= 1) return "Next!";
    try {
      const v = await DB.getVendor(vendorId);
      const prepMin = v?.prepTimeMin || 10;
      const est = Math.ceil((queuePos * prepMin) / 2) + minWait;
      return `~${est} min wait`;
    } catch (err) {
      return `~${queuePos * 5} min wait`;
    }
  }
};
