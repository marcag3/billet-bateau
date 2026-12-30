<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * The account of a guest and their emailed links last as long as a booking made with their address, in any program and
     * in any state. Only the database sees every way to lose the last one: the deletion of a program, of a booking, or
     * another address.
     *
     * Requests wait for each other on the row of the account. Whoever takes a booking away locks it, then looks for
     * another booking: two deletions at once never count on each other. Whoever adds a booking shares it until they are
     * done. `App\Models\Customer::whoMaySignIn()` does the same on the booking that a new account comes from.
     */
    public function up(): void
    {
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION delete_guests_without_booking(addresses text[]) RETURNS void LANGUAGE plpgsql AS $$
            BEGIN
                PERFORM 1 FROM customers WHERE email = ANY (addresses) ORDER BY email FOR UPDATE;

                -- Each statement sees what was committed while the one before waited.
                DELETE FROM customers WHERE email = ANY (addresses)
                    AND NOT EXISTS (SELECT 1 FROM bookings WHERE lower(contact_email) = customers.email);
                DELETE FROM customer_links WHERE email = ANY (addresses)
                    AND NOT EXISTS (SELECT 1 FROM bookings WHERE lower(contact_email) = customer_links.email);
            END
            $$
        SQL);
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION follow_deleted_bookings() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                PERFORM delete_guests_without_booking(ARRAY(
                    SELECT DISTINCT lower(contact_email) FROM deleted WHERE contact_email IS NOT NULL
                ));

                RETURN NULL;
            END
            $$
        SQL);
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION follow_booking_address() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                PERFORM 1 FROM customers WHERE email = lower(NEW.contact_email) FOR KEY SHARE;

                IF TG_OP = 'UPDATE' AND lower(OLD.contact_email) IS DISTINCT FROM lower(NEW.contact_email) THEN
                    PERFORM delete_guests_without_booking(ARRAY[lower(OLD.contact_email)]);
                END IF;

                RETURN NULL;
            END
            $$
        SQL);
        DB::statement(<<<'SQL'
            CREATE TRIGGER follow_deleted_bookings AFTER DELETE ON bookings
            REFERENCING OLD TABLE AS deleted FOR EACH STATEMENT EXECUTE FUNCTION follow_deleted_bookings()
        SQL);
        DB::statement(<<<'SQL'
            CREATE TRIGGER follow_booking_address AFTER INSERT OR UPDATE OF contact_email ON bookings
            FOR EACH ROW EXECUTE FUNCTION follow_booking_address()
        SQL);

        DB::statement('SELECT delete_guests_without_booking(ARRAY(SELECT email FROM customers UNION SELECT email FROM customer_links))');
    }

    /**
     * The deleted accounts do not come back.
     */
    public function down(): void
    {
        DB::statement('DROP TRIGGER follow_booking_address ON bookings');
        DB::statement('DROP TRIGGER follow_deleted_bookings ON bookings');
        DB::statement('DROP FUNCTION follow_booking_address()');
        DB::statement('DROP FUNCTION follow_deleted_bookings()');
        DB::statement('DROP FUNCTION delete_guests_without_booking(text[])');
    }
};
