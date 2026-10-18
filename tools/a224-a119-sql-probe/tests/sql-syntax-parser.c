/* Offline grammar only: this program never connects to or executes against PostgreSQL. */
#include <pg_query.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(void) {
    const size_t limit = 2 * 1024 * 1024;
    char *input = malloc(limit + 2);
    if (!input) return 4;
    const size_t length = fread(input, 1, limit + 1, stdin);
    if (ferror(stdin) || length > limit || memchr(input, '\0', length)) {
        free(input);
        puts("{\"error\":\"PARSER_INPUT_INVALID\"}");
        return 4;
    }
    input[length] = '\0';
    PgQueryParseResult result = pg_query_parse(input);
    int status = 0;
    if (result.error) {
        printf("{\"error\":\"PG_PARSE_ERROR\",\"cursorPosition\":%d,\"postgresVersion\":%d}\n",
               result.error->cursorpos, PG_VERSION_NUM);
        status = 2;
    } else if (result.stderr_buffer && result.stderr_buffer[0]) {
        puts("{\"error\":\"PARSER_STDERR_UNEXPECTED\"}");
        status = 3;
    } else {
        puts(result.parse_tree);
    }
    pg_query_free_parse_result(result);
    pg_query_exit();
    free(input);
    return status;
}
