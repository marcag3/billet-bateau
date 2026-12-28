<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * PowerSync looks up rows by their own program: through a parent, it counts one lookup for each booking, voyage and
 * template day, and stops the sync of the account past 1000.
 */
return new class extends Migration
{
    /**
     * Each table, the column of the parent that it is deleted with, and the table of this parent.
     */
    private const array PARENTS = [
        'booking_tickets' => ['booking_id', 'bookings'],
        'passengers' => ['voyage_id', 'voyages'],
        'voyage_boat' => ['voyage_id', 'voyages'],
        'voyage_guide' => ['voyage_id', 'voyages'],
        'template_day_slots' => ['template_day_id', 'template_days'],
    ];

    /**
     * A trigger fills the column, because inserts without Eloquent fire no event. It also works for the code that ran
     * before this migration. The foreign key refuses what the trigger does not see: a parent that changes program, or a
     * program written by hand.
     *
     * Every existing row has a parent. A passenger, boat or guide whose booking or fleet is of another program goes with
     * its voyage, as before.
     */
    public function up(): void
    {
        foreach (array_unique(array_column(self::PARENTS, 1)) as $parent) {
            Schema::table($parent, function (Blueprint $table): void {
                $table->unique(['id', 'program_id']);
            });
        }

        // OR REPLACE: `migrate:fresh` drops the tables, not the functions.
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION fill_program_id() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                EXECUTE format('SELECT program_id FROM %I WHERE id = ($1).%I', TG_ARGV[1], TG_ARGV[0]) INTO NEW.program_id USING NEW;
                RETURN NEW;
            END
            $$
        SQL);

        foreach (self::PARENTS as $name => [$column, $parent]) {
            Schema::table($name, function (Blueprint $table): void {
                $table->ulid('program_id')->nullable();
            });

            DB::statement("UPDATE {$name} SET program_id = {$parent}.program_id FROM {$parent} WHERE {$parent}.id = {$name}.{$column}");

            Schema::table($name, function (Blueprint $table) use ($column, $parent): void {
                $table->ulid('program_id')->nullable(false)->change();
                $table->dropForeign([$column]);
                $table->foreign([$column, 'program_id'])->references(['id', 'program_id'])->on($parent)->cascadeOnDelete();
            });

            DB::statement("CREATE TRIGGER fill_program_id BEFORE INSERT OR UPDATE OF {$column} ON {$name} FOR EACH ROW EXECUTE FUNCTION fill_program_id('{$column}', '{$parent}')");
        }
    }

    public function down(): void
    {
        DB::statement('DROP FUNCTION fill_program_id() CASCADE');

        foreach (self::PARENTS as $name => [$column, $parent]) {
            Schema::table($name, function (Blueprint $table) use ($column, $parent): void {
                $table->dropForeign([$column, 'program_id']);
                $table->dropColumn('program_id');
                $table->foreign($column)->references('id')->on($parent)->cascadeOnDelete();
            });
        }

        foreach (array_unique(array_column(self::PARENTS, 1)) as $parent) {
            Schema::table($parent, function (Blueprint $table): void {
                $table->dropUnique(['id', 'program_id']);
            });
        }
    }
};
