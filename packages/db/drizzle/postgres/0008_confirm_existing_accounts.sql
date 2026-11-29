-- Accounts made before sign-ups could ask people to confirm their address were all made by an admin,
-- by setup or by an import, so they count as confirmed. Otherwise they'd be locked out the moment
-- sign-ups started requiring it.
UPDATE "users" SET "email_verified" = true WHERE "email_verified" = false;
