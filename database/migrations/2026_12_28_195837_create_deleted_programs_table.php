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

        // The deletions that the journal knows. It also holds, as accepted, the deletion of a program that was never
        // there, because its creation was refused. Read as text: the operators
        // of JSON fail on an answer with the character U+0000.
        DB::statement(<<<'SQL'
            INSERT INTO deleted_programs (id, deleted_at)
            SELECT row_id, min(created_at)
            FROM upload_journal AS deletion
            WHERE type = 'programs' AND op = 'DELETE' AND answer::text LIKE '{"status":"applied"%'
                AND NOT EXISTS (SELECT FROM programs WHERE programs.id = deletion.row_id)
                AND NOT EXISTS (
                    SELECT FROM upload_journal AS creation
                    WHERE creation.type = 'programs' AND creation.op = 'PUT' AND creation.row_id = deletion.row_id
                        AND creation.answer::text LIKE '{"status":"rejected"%'
                )
            GROUP BY row_id
        SQL);
    }

    public function down(): void
    {
        DB::statement('DROP FUNCTION remember_deleted_program() CASCADE');
        Schema::dropIfExists('deleted_programs');
    }
};
