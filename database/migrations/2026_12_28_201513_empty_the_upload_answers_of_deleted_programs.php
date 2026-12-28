<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * See `App\PowerSync\UploadJournal`. A trigger, because no other place sees every deletion of a program.
     *
     * Nothing tells the program of the answers given until now: only their status stays.
     */
    public function up(): void
    {
        Schema::table('upload_journal', function (Blueprint $table): void {
            // No foreign key: the line outlives the program.
            $table->ulid('program_id')->nullable();
            $table->string('status')->nullable();
            // Not `jsonb`, which refuses the character U+0000, like `answer` before them.
            $table->json('errors')->nullable();
            $table->json('warnings')->nullable();
        });

        // Read as a text: the JSON operators fail on U+0000.
        DB::statement(<<<'SQL'
            UPDATE upload_journal SET status = substring(answer::text from '"status" *: *"([a-z]+)"'), follow_up = NULL
        SQL);

        Schema::table('upload_journal', function (Blueprint $table): void {
            $table->dropColumn('answer');
        });

        // Few lines hold something to empty, among all the changes of a program.
        DB::statement(<<<'SQL'
            CREATE INDEX upload_journal_program_id_index ON upload_journal (program_id)
            WHERE coalesce(errors, warnings, follow_up) IS NOT NULL
        SQL);

        // The lines are locked in the order of an upload that finishes its own: neither then waits for the other forever.
        // OR REPLACE: `migrate:fresh` drops the tables, not the functions.
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION empty_upload_answers() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                PERFORM 1 FROM upload_journal
                WHERE program_id = OLD.id AND coalesce(errors, warnings, follow_up) IS NOT NULL
                ORDER BY user_id, client_id, op_id FOR UPDATE;

                UPDATE upload_journal SET errors = NULL, warnings = NULL, follow_up = NULL
                WHERE program_id = OLD.id AND coalesce(errors, warnings, follow_up) IS NOT NULL;

                RETURN NULL;
            END
            $$
        SQL);

        DB::statement('CREATE TRIGGER empty_upload_answers AFTER DELETE ON programs FOR EACH ROW EXECUTE FUNCTION empty_upload_answers()');
    }

    public function down(): void
    {
        DB::statement('DROP FUNCTION empty_upload_answers() CASCADE');

        Schema::table('upload_journal', function (Blueprint $table): void {
            $table->json('answer')->nullable();
        });

        DB::statement("UPDATE upload_journal SET answer = json_build_object('status', status, 'errors', errors, 'warnings', warnings)");

        Schema::table('upload_journal', function (Blueprint $table): void {
            $table->dropColumn(['program_id', 'status', 'errors', 'warnings']);
        });
    }
};
