<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Whoever boarded is a row of `passengers`. The code of before reads the table: run this with the app stopped.
     */
    public function up(): void
    {
        $this->stopIfSomethingWouldBeLost();

        Schema::table('passengers', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('check_in_id');
        });
        Schema::drop('check_ins');

        DB::table('deleted_rows')->where('table_name', 'check_ins')->delete();
    }

    /**
     * Brings back the structure, not the check-ins: their rows are gone for good. The guests on board stay in
     * `passengers`.
     */
    public function down(): void
    {
        Schema::create('check_ins', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('booking_id')->unique()->constrained('bookings')->cascadeOnDelete();
            $table->foreignUlid('voyage_id')->constrained('voyages')->cascadeOnDelete();
            $table->text('notes')->nullable();
            $table->timestamps();

            $table->index(['voyage_id']);
        });
        DB::statement('CREATE TRIGGER remember_deleted_row AFTER DELETE ON check_ins FOR EACH ROW EXECUTE FUNCTION remember_deleted_row()');

        Schema::table('passengers', function (Blueprint $table): void {
            $table->foreignUlid('check_in_id')->nullable()->constrained('check_ins')->nullOnDelete();
        });
    }

    /**
     * A note is nowhere else, and a booking whose check-in has no passenger would no longer count as boarded.
     */
    private function stopIfSomethingWouldBeLost(): void
    {
        $ids = DB::table('check_ins')
            ->whereRaw("trim(coalesce(notes, '')) <> ''")
            ->orWhereNotExists(static fn ($query) => $query
                ->from('passengers')
                ->whereColumn('passengers.booking_id', 'check_ins.booking_id'))
            ->orderBy('id')
            ->pluck('id');

        if ($ids->isNotEmpty()) {
            throw new RuntimeException(
                'Nothing was changed. These rows of `check_ins` have a note, or a booking with nobody in `passengers`: '
                .$ids->implode(', ')
                .'. Copy the note elsewhere, or find out who boarded and add them to `passengers`. Then empty the note or delete the row, and run the migration again.',
            );
        }
    }
};
