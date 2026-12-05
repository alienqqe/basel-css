package ch.hackapertus.insurance;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

import java.io.IOException;

@SpringBootApplication
public class Main {
    public static void main(String[] args) throws IOException {
        if (args.length == 1 && "ingest".equals(args[0])) {
            SourceIngestion.run();
            return;
        }
        SpringApplication.run(Main.class, args);
    }
}
