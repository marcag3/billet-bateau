<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** What leaves with a departure, and comes back with it. */
    private const array CREW_TABLES = ['voyage_boat', 'voyage_guide'];

    /**
     * A deleted departure is marked, with its boats and guides, and `voyage_creations` and `deleted_rows` have nothing left
     * to remember. Departures deleted before are gone for good.
     */
    public function up(): void
    {
        Schema::table('voyages', function (Blueprint $table): void {
            $table->ulid('creation_id')->nullable();
            $table->softDeletes();
        });

        DB::statement('UPDATE voyages SET creation_id = voyage_creations.id FROM voyage_creations WHERE voyage_creations.created_voyage_id = voyages.id');

        foreach (self::CREW_TABLES as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->softDeletes();
            });
        }

        // What the foreign keys do when a row is erased. PowerSync cannot read the mark of the departure through a join, so
        // its boats and guides carry a copy. Without its trip, nothing can bring the departure back.
        // OR REPLACE: `migrate:fresh` drops the tables, not the functions.
        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION follow_deleted_voyage() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NEW.deleted_at IS NOT NULL AND NEW.trip_id IS NULL THEN
                    DELETE FROM voyages WHERE id = NEW.id;
                    RETURN NULL;
                END IF;

                IF NEW.deleted_at IS NOT NULL THEN
                    DELETE FROM passengers WHERE voyage_id = NEW.id;
                    UPDATE bookings SET cancelled_by_voyage_id = NULL WHERE cancelled_by_voyage_id = NEW.id;
                END IF;

                UPDATE voyage_boat SET deleted_at = NEW.deleted_at WHERE voyage_id = NEW.id;
                UPDATE voyage_guide SET deleted_at = NEW.deleted_at WHERE voyage_id = NEW.id;
                RETURN NULL;
            END
            $$
        SQL);
        DB::statement(<<<'SQL'
            CREATE TRIGGER follow_deleted_voyage AFTER UPDATE OF deleted_at, trip_id ON voyages FOR EACH ROW
            WHEN (OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION follow_deleted_voyage()
        SQL);

        DB::statement('DROP FUNCTION remember_deleted_row() CASCADE');
        Schema::drop('deleted_rows');
        Schema::drop('voyage_creations');
    }

    /**
     * Brings back the structure, not the traces of what was deleted.
     */
    public function down(): void
    {
        DB::statement('DROP FUNCTION follow_deleted_voyage() CASCADE');
        DB::table('voyages')->whereNotNull('deleted_at')->delete();

        foreach (self::CREW_TABLES as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->dropSoftDeletes();
            });
        }

        Schema::table('voyages', function (Blueprint $table): void {
            $table->dropColumn(['creation_id', 'deleted_at']);
        });

        Schema::create('deleted_rows', function (Blueprint $table): void {
            $table->string('table_name');
            $table->ulid('id');
            $table->timestampTz('deleted_at')->useCurrent();

            $table->primary(['table_name', 'id']);
        });
        Schema::create('voyage_creations', function (Blueprint $table): void {
            $table->ulid('id');
            $table->ulid('trip_id');
            $table->ulid('voyage_id')->index();
            $table->ulid('water_route_id');
            $table->foreignUlid('created_voyage_id')->nullable()->index()->constrained('voyages')->nullOnDelete();
            $table->timestampTz('created_at')->useCurrent();

            $table->primary(['trip_id', 'id']);
        });

        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION remember_deleted_row() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO deleted_rows (table_name, id) VALUES (TG_TABLE_NAME, OLD.id) ON CONFLICT DO NOTHING;
                RETURN NULL;
            END
            $$
        SQL);

        foreach (self::CREW_TABLES as $name) {
            DB::statement("CREATE TRIGGER remember_deleted_row AFTER DELETE ON {$name} FOR EACH ROW EXECUTE FUNCTION remember_deleted_row()");
        }
    }
};
