CREATE INDEX idx_md_product_upper_code_prefix ON md_product (upper(code) text_pattern_ops);
