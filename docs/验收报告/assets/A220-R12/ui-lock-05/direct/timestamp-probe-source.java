import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import org.springframework.boot.autoconfigure.jackson.JacksonProperties;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;

class A220R12TimestampProbe {
  public static void main(String[] args) throws Exception {
    var type = Class.forName("org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration$Jackson2ObjectMapperBuilderCustomizerConfiguration$StandardJackson2ObjectMapperBuilderCustomizer");
    var constructor = type.getDeclaredConstructor(JacksonProperties.class, Collection.class);
    constructor.setAccessible(true);
    var customizer = (Jackson2ObjectMapperBuilderCustomizer) constructor.newInstance(new JacksonProperties(), List.of());
    var builder = Jackson2ObjectMapperBuilder.json();
    customizer.customize(builder);
    ObjectMapper mapper = builder.build();
    Timestamp value = Timestamp.from(Instant.parse("2026-10-07T00:30:01.123456Z"));
    var result = Map.of("expiresAt", value, "jdbcTimestampNanos", value.getNanos(),
      "serializer", mapper.getSerializerProviderInstance().findValueSerializer(Timestamp.class).getClass().getName(),
      "writeDatesAsTimestamps", mapper.isEnabled(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS));
    System.out.println(mapper.writeValueAsString(result));
  }
}
