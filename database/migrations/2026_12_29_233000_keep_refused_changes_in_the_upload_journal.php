<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * See `App\PowerSync\UploadJournal`. The code that ran before leaves the new column empty.
     */
    public function up(): void
    {
        Schema::table('upload_journal', function (Blueprint $table): void {
            // Not `jsonb`, which refuses the character U+0000, like the others.
            $table->json('refused_change')->nullable();
            // Empty when the server does not understand the change.
            $table->string('type')->nullable()->change();
            $table->string('op')->nullable()->change();
            $table->ulid('row_id')->nullable()->change();
        });

        $this->emptyWithTheProgram(['errors', 'warnings', 'follow_up', 'refused_change']);
    }

    public function down(): void
    {
        DB::table('upload_journal')->whereNull('row_id')->delete();
        $this->emptyWithTheProgram(['errors', 'warnings', 'follow_up']);

        Schema::table('upload_journal', function (Blueprint $table): void {
            $table->dropColumn('refused_change');
            $table->string('type')->nullable(false)->change();
            $table->string('op')->nullable(false)->change();
            $table->ulid('row_id')->nullable(false)->change();
        });
    }

    /**
     * @param  list<string>  $columns  What the deletion of a program empties: see the migration `2026_12_28_201513`.
     */
    private function emptyWithTheProgram(array $columns): void
    {
        $isFilled = 'coalesce('.implode(', ', $columns).') IS NOT NULL';
        $emptied = implode(' = NULL, ', $columns).' = NULL';

        DB::statement('DROP INDEX upload_journal_program_id_index');
        DB::statement("CREATE INDEX upload_journal_program_id_index ON upload_journal (program_id) WHERE {$isFilled}");
        DB::statement(<<<SQL
            CREATE OR REPLACE FUNCTION empty_upload_answers() RETURNS trigger LANGUAGE plpgsql AS \$\$
            BEGIN
                PERFORM 1 FROM upload_journal
                WHERE program_id = OLD.id AND {$isFilled}
                ORDER BY user_id, client_id, op_id FOR UPDATE;

                UPDATE upload_journal SET {$emptied}
                WHERE program_id = OLD.id AND {$isFilled};

                RETURN NULL;
            END
            \$\$
        SQL);
    }
};
