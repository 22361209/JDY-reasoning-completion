/* Only parses newly rendered fixture SQL; never connects to a database. */
#include <pg_query.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(void) {
 const size_t limit=2*1024*1024;
 char *input=malloc(limit+2);if(!input)return 4;
 size_t n=fread(input,1,limit+1,stdin);if(ferror(stdin)||n>limit||memchr(input,'\0',n)){free(input);return 4;}input[n]='\0';
 PgQueryParseResult sql=pg_query_parse(input);if(sql.error){printf("{\"error\":\"SQL_PARSE\",\"position\":%d}\n",sql.error->cursorpos);pg_query_free_parse_result(sql);free(input);return 2;}pg_query_free_parse_result(sql);
 PgQueryPlpgsqlParseResult body=pg_query_parse_plpgsql(input);if(body.error){printf("{\"error\":\"PLPGSQL_PARSE\",\"position\":%d}\n",body.error->cursorpos);pg_query_free_plpgsql_parse_result(body);free(input);return 3;}
 printf("{\"ok\":true,\"postgresVersion\":%d}\n",PG_VERSION_NUM);pg_query_free_plpgsql_parse_result(body);pg_query_exit();free(input);return 0;
}
