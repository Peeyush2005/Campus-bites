// ============================================================
//  Kuksi — js/queue.js
//  Queue position & wait-time display helpers (server-assigned queueNumber)
// ============================================================

const QueueManager = {
  getQueuePosition(order) {
    if (!order) return 1;
    return Number(order.queueNumber) > 0 ? Number(order.queueNumber) : 1;
  },

  async getWaitTimeStr(queuePos) {
    const minWait = 2;
    if (queuePos <= 1) return "Next!";
    try {
      const rest = await DB.getRestaurant();
      const prepMin = rest?.prepTimeMin || 10;
      const est = Math.ceil((queuePos * prepMin) / 2) + minWait;
      return `~${est} min wait`;
    } catch (err) {
      return `~${queuePos * 5} min wait`;
    }
  }
};
