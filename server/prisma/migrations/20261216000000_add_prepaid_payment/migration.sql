-- Orders paid before delivery (typed in the admin or by Claude): the courier
-- collects 0 while the order keeps its real total for profit and sadaqa.
ALTER TYPE "PaymentMethod" ADD VALUE 'PREPAID';
