// ============================================================
//  Kuksi — js/invoice.js
//  Client-side PDF invoice generation using pinned jsPDF CDN
// ============================================================

const InvoiceGenerator = {
  async downloadPDF(orderId) {
    const order = await DB.getOrder(orderId);
    if (!order) return showToast("Order not found", "error");

    const user = await DB.getUser(order.userId);

    try {
      if (typeof window.jspdf === "undefined" && typeof window.jsPDF === "undefined") {
        showToast("Loading PDF generator...", "info");
        await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");
        await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.5.31/jspdf.plugin.autotable.min.js");
      }

      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFillColor(11, 60, 109);
      doc.rect(0, 0, pageWidth, 40, "F");

      doc.setTextColor(255, 255, 255);
      doc.setFontSize(24);
      doc.setFont("helvetica", "bold");
      doc.text(APP_NAME, 14, 25);

      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      doc.text("Amity University", pageWidth - 14, 25, { align: "right" });

      doc.setTextColor(40, 40, 40);
      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text("Order Receipt / Invoice", 14, 55);

      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      const invId = generateInvoiceId(order.orderId);
      doc.text(`Invoice No: ${invId}`, 14, 65);
      doc.text(`Order Id: ${order.orderId}`, 14, 71);
      doc.text(`Date: ${formatDateTime(order.createdAt)}`, 14, 77);
      if (order.transactionRef) {
        doc.text(`Transaction Ref: ${order.transactionRef}`, 14, 83);
      }

      doc.setFont("helvetica", "bold");
      doc.text("Restaurant:", pageWidth - 14, 65, { align: "right" });
      doc.setFont("helvetica", "normal");
      doc.text(order.vendorName || RESTAURANT_NAME, pageWidth - 14, 71, { align: "right" });

      doc.setDrawColor(200, 200, 200);
      doc.line(14, 90, pageWidth - 14, 90);

      doc.setFont("helvetica", "bold");
      doc.text("Billed To:", 14, 99);
      doc.setFont("helvetica", "normal");
      doc.text(user?.name || order.userName || "Student", 14, 106);
      if (user?.email || order.userEmail) {
        doc.text(user?.email || order.userEmail, 14, 112);
      }

      const tableData = (order.items || []).map((item, index) => [
        index + 1,
        item.name,
        `Rs. ${item.price}`,
        item.qty,
        `Rs. ${item.price * item.qty}`
      ]);

      doc.autoTable({
        startY: 122,
        head: [["#", "Item Description", "Unit Price", "Qty", "Amount"]],
        body: tableData,
        theme: "striped",
        headStyles: { fillColor: [11, 60, 109] },
        styles: { fontSize: 10, cellPadding: 5 }
      });

      const finalY = doc.lastAutoTable.finalY + 15;

      doc.setFontSize(11);
      doc.text("Subtotal:", pageWidth - 50, finalY);
      doc.text(`Rs. ${order.totalAmount}`, pageWidth - 14, finalY, { align: "right" });

      doc.setFont("helvetica", "bold");
      doc.text("Total Paid:", pageWidth - 50, finalY + 8);
      doc.text(`Rs. ${order.totalAmount}`, pageWidth - 14, finalY + 8, { align: "right" });

      doc.setFont("helvetica", "normal");
      doc.text("Paid via Razorpay", 14, finalY + 8);

      if (order.coinsEarned > 0) {
        doc.setTextColor(217, 119, 6);
        doc.text(`Reward Coins Earned: +${order.coinsEarned}`, 14, finalY + 16);
      }

      if (order.pickupToken) {
        doc.setTextColor(5, 150, 105);
        doc.setFontSize(11);
        doc.text(`Digital Token: #${order.pickupToken}`, 14, finalY + 28);
      }
      if (order.paperTokenNumber) {
        doc.text(`Paper Token: #${order.paperTokenNumber}`, 14, finalY + 35);
      }

      doc.setTextColor(150, 150, 150);
      doc.setFontSize(9);
      doc.text(`Thank you for using ${APP_NAME}!`, pageWidth / 2, doc.internal.pageSize.getHeight() - 20, { align: "center" });

      doc.save(`${invId}.pdf`);
      showToast("Invoice downloaded successfully", "success");
    } catch (e) {
      console.error(e);
      showToast("Failed to generate PDF.", "error");
    }
  }
};
