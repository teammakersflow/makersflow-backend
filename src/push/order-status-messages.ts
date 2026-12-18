/**
 * What the student sees (in the app and as a phone alert) when their order
 * changes status. Same wording the old Supabase function used.
 */
export const ORDER_STATUS_MESSAGES: Record<string, { title: string; body: string }> = {
  paid: { title: 'Payment Confirmed', body: 'Your payment has been confirmed. We are preparing your order.' },
  packed: { title: 'Order Packed', body: 'Your order has been packed and is ready for dispatch.' },
  shipped: { title: 'Order Shipped', body: 'Your order is on its way! Track it in My Orders.' },
  out_for_delivery: { title: 'Out for Delivery', body: 'Your order is out for delivery. Expect it today!' },
  delivered: { title: 'Order Delivered', body: 'Your order has been delivered. Enjoy! Rate your experience in the app.' },
  cancelled: { title: 'Order Cancelled', body: 'Your order has been cancelled. Contact support if you need help.' },
  refund_requested: { title: 'Refund Requested', body: 'Your refund request has been received. Our team will review it shortly.' },
};
