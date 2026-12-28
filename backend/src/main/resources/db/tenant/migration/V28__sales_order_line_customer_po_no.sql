ALTER TABLE sales_order_line ADD COLUMN customer_po_no VARCHAR(100);

UPDATE sales_order_line AS line
SET customer_po_no = orders.customer_po_no
FROM sales_order AS orders
WHERE line.order_id = orders.id
  AND line.customer_po_no IS NULL
  AND NULLIF(btrim(orders.customer_po_no), '') IS NOT NULL;

CREATE INDEX idx_sales_order_line_customer_po_no
    ON sales_order_line (order_id, customer_po_no) WHERE customer_po_no IS NOT NULL;
