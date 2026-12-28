<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * See `App\PowerSync\DeletedPrograms`. A trigger, because no other place sees every deletion. It also works for the
     * code that ran before this migration.
     */
    public function up(): void
    {
        Schema::create('deleted_programs', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->timestampTz('deleted_at')->useCurrent();
        });

        // OR REPLACE: `migrate:fresh` drops the tables, not the functions.
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION remember_deleted_program() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO deleted_programs (id) VALUES (OLD.id) ON CONFLICT DO NOTHING;
                RETURN NULL;
            END
            $$
        SQL);

        DB::statement('CREATE TRIGGER remember_deleted_program AFTER DELETE ON programs FOR EACH ROW EXECUTE FUNCTION remember_deleted_program()');
    }

    public function down(): void
    {
        DB::statement('DROP FUNCTION remember_deleted_program() CASCADE');
        Schema::dropIfExists('deleted_programs');
    }
};
