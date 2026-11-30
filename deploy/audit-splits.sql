-- Execute com sqlite3 -readonly. Estornos têm rateios negativos.
SELECT
  t.id AS transaction_id,
  t.type,
  CASE WHEN t.type = 'refund' THEN -t.amount_cents ELSE t.amount_cents END AS expected_cents,
  COALESCE(SUM(s.amount_cents), 0) AS split_cents,
  COUNT(s.id) AS split_count
FROM transactions AS t
LEFT JOIN transaction_splits AS s
  ON s.transaction_id = t.id AND s.deleted_at IS NULL
WHERE t.deleted_at IS NULL
  AND t.type IN ('income', 'expense', 'refund')
GROUP BY t.id
HAVING split_cents <> expected_cents
ORDER BY t.id;
