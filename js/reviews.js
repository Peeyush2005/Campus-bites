// ============================================================
//  CampusBites — js/reviews.js
//  Submit and fetch reviews, verified purchase checks
// ============================================================

const Reviews = {
  // Renders the review modal content
  openReviewModal(orderId, vendorId, vendorName) {
    const html = `
      <div style="text-align:center; margin-bottom:var(--space-4)">
        <p>How was your meal from <strong>${vendorName}</strong>?</p>
      </div>
      
      <form id="review-form" onsubmit="Reviews.submitReview(event, '${orderId}', '${vendorId}')">
        <input type="hidden" name="orderId" value="${orderId}">
        <input type="hidden" name="vendorId" value="${vendorId}">
        
        <div class="form-group">
          <label>Food Quality</label>
          <div class="star-input" id="stars-food">
             ${[5,4,3,2,1].map(n => `<input type="radio" id="f${n}" name="food" value="${n}" required/><label for="f${n}">★</label>`).join("")}
          </div>
        </div>

        <div class="form-group">
          <label>Speed of Service</label>
          <div class="star-input" id="stars-speed">
             ${[5,4,3,2,1].map(n => `<input type="radio" id="s${n}" name="speed" value="${n}" required/><label for="s${n}">★</label>`).join("")}
          </div>
        </div>

        <div class="form-group">
          <label>Value for Money</label>
          <div class="star-input" id="stars-value">
             ${[5,4,3,2,1].map(n => `<input type="radio" id="v${n}" name="value" value="${n}" required/><label for="v${n}">★</label>`).join("")}
          </div>
        </div>
        
        <div class="form-group">
          <label>Optional Comments</label>
          <textarea name="comment" class="form-control" placeholder="What did you love?"></textarea>
        </div>
        
        <button type="submit" class="btn btn-primary btn-full mt-2">Submit Review</button>
      </form>
    `;
    
    document.getElementById('review-modal-body').innerHTML = html;
    openModal('review-modal');
  },

  async submitReview(e, orderId, vendorId) {
    e.preventDefault();
    const form = e.target;
    const session = getSession();
    
    const food = parseInt(form.food.value);
    const speed = parseInt(form.speed.value);
    const value = parseInt(form.value.value);
    const avg = parseFloat(((food + speed + value) / 3).toFixed(1));

    const review = {
      userId: session.userId,
      userName: session.name,
      vendorId: vendorId,
      orderId: orderId,
      rating: avg,
      metrics: { food, speed, value },
      comment: form.comment.value.trim(),
      verified: true, // only shown for completed orders
      createdAt: new Date().toISOString()
    };

    await DB.addReview(review);

    // Tag the order locally so we don't show the Review button again for this order
    const flags = JSON.parse(localStorage.getItem(`cb_reviewed_${session.userId}`) || "{}");
    flags[orderId] = review.id;
    localStorage.setItem(`cb_reviewed_${session.userId}`, JSON.stringify(flags));

    closeModal('review-modal');
    showToast("Thanks for your review! ⭐", "success");
    STUDENT_APP.renderPage();
  },

  hasReviewed(userId, orderId) {
    const flags = JSON.parse(localStorage.getItem(`cb_reviewed_${userId}`) || "{}");
    return !!flags[orderId];
  }
};
