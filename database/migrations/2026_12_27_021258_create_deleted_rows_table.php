<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * A trigger, because cascades and query deletes fire no event of Eloquent. It also works for the code that ran
     * before this migration.
     */
    public function up(): void
    {
        Schema::create('deleted_rows', function (Blueprint $table): void {
            $table->string('table_name');
            $table->ulid('id');
            $table->timestampTz('deleted_at')->useCurrent();

            $table->primary(['table_name', 'id']);
        });

        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION remember_deleted_row() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO deleted_rows (table_name, id) VALUES (TG_TABLE_NAME, OLD.id) ON CONFLICT DO NOTHING;
                RETURN NULL;
            END
            $$
        SQL);

        foreach (['passengers', 'check_ins', 'booking_tickets'] as $table) {
            DB::statement("CREATE TRIGGER remember_deleted_row AFTER DELETE ON {$table} FOR EACH ROW EXECUTE FUNCTION remember_deleted_row()");
        }
    }

    public function down(): void
    {
        DB::statement('DROP FUNCTION remember_deleted_row() CASCADE');
        Schema::dropIfExists('deleted_rows');
    }
};
