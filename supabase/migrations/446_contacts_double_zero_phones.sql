-- 446: contacts saved as "00966…" get the number WhatsApp uses ("966…").
--
-- The contacts form and the CSV import kept the 00 in front of international
-- numbers, so the customer's own messages (and STOP) landed on a second
-- contact. Only rows whose clean number is not saved yet are renamed; where
-- both exist, the two are left to CRM > Duplicates. Loyalty accounts are found
-- by number, so theirs follows. Nothing is deleted.

UPDATE public.contacts c
   SET phone = substr(c.phone, 3)
 WHERE c.phone LIKE '00%'
   AND c.phone ~ '^00[1-9][0-9]{7,14}$'
   AND NOT EXISTS (
     SELECT 1 FROM public.contacts d
      WHERE d.user_id = c.user_id
        AND d.phone IN (substr(c.phone, 3), '+' || substr(c.phone, 3))
   );

UPDATE public.loyalty_accounts a
   SET phone = substr(a.phone, 3)
 WHERE a.phone LIKE '00%'
   AND a.phone ~ '^00[1-9][0-9]{7,14}$'
   AND NOT EXISTS (
     SELECT 1 FROM public.loyalty_accounts b
      WHERE b.user_id = a.user_id AND b.phone = substr(a.phone, 3)
   );
