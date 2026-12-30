<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** The columns that a deletion emptied, by table, and what each one names. */
    private const array USES = [
        'boats' => ['boat_type_id' => 'boat_types'],
        'products' => ['boat_type_id' => 'boat_types', 'water_route_id' => 'water_routes'],
        'template_day_slots' => ['product_id' => 'products'],
        'ticket_types' => ['depends_on_ticket_type_id' => 'ticket_types'],
    ];

    /**
     * The boat type and the route of a slot stay as they are: a copy that staff do not see, of what its product had when
     * they chose it.
     *
     * The deletion of a program takes its slots itself, as it does the other rows: before the check of what they use.
     */
    public function up(): void
    {
        // A maximum without the type that it counts, which was deleted: no change of the ticket type could be saved.
        DB::table('ticket_types')
            ->whereNull('depends_on_ticket_type_id')
            ->whereNotNull('max_per_reference_ticket')
            ->update(['max_per_reference_ticket' => null]);

        $this->replaceForeignKeys(isRestrictive: true);

        Schema::table('template_day_slots', function (Blueprint $table): void {
            $table->foreign('program_id')->references('id')->on('programs')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('template_day_slots', function (Blueprint $table): void {
            $table->dropForeign(['program_id']);
        });

        $this->replaceForeignKeys(isRestrictive: false);
    }

    private function replaceForeignKeys(bool $isRestrictive): void
    {
        foreach (self::USES as $name => $columns) {
            Schema::table($name, function (Blueprint $table) use ($columns, $isRestrictive): void {
                foreach ($columns as $column => $used) {
                    $table->dropForeign([$column]);
                    $key = $table->foreign($column)->references('id')->on($used);
                    $isRestrictive ? $key->restrictOnDelete() : $key->nullOnDelete();
                }
            });
        }
    }
};
