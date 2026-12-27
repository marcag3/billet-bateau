<?php

namespace App\Http\Controllers;

use App\Models\Program;
use App\Support\SharingPreview;
use Illuminate\Contracts\View\View;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;

/**
 * The pages of the public app, which all have the same HTML except for their sharing preview.
 */
class PublicPageController extends Controller
{
    public function show(Request $request): View
    {
        return $this->page($request->is('/') ? SharingPreview::home() : SharingPreview::general());
    }

    /**
     * A program that guests cannot open answers like one that does not exist.
     */
    public function program(string $identifier): View
    {
        $program = $this->publishedProgram($identifier);

        return $this->page($program === null ? SharingPreview::general() : SharingPreview::ofProgram($program));
    }

    /**
     * By the rule of the public API. Without the database, the page opens all the same: the app then says what is wrong.
     */
    private function publishedProgram(string $identifier): ?Program
    {
        try {
            return (new Program)->resolveRouteBinding($identifier, 'slug');
        } catch (QueryException $exception) {
            report($exception);

            return null;
        }
    }

    private function page(SharingPreview $preview): View
    {
        return view('public', ['preview' => $preview]);
    }
}
